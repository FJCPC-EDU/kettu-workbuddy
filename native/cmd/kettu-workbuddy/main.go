package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"kettu-workbuddy/native/protocol"
)

const version = "0.5.15"

// maxLineBytes is the largest request line accepted from stdin (the host caps
// native.send at 1 MB of JSON; leave room for the newline).
const maxLineBytes = 1024 * 1024

// maxImportBytes bounds an explicitly selected account backup.
const maxImportBytes = 2 * 1024 * 1024

// maxExportBytes bounds the account JSON accepted by `exportWrite`.
const maxExportBytes = 512 * 1024

type app struct {
	mu       sync.Mutex
	out      *syncWriter
	proxies  map[string]*protocolProxy
	quit     chan struct{}
	quitOnce sync.Once
}

type protocolProxy struct {
	listen string
	port   int
	cancel func()
}

type syncWriter struct {
	mu sync.Mutex
	w  *bufio.Writer
}

func (s *syncWriter) line(v any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := protocol.EncodeLine(v)
	if err != nil {
		return
	}
	_, _ = s.w.Write(data)
	_ = s.w.Flush()
}

func main() {
	stdout := &syncWriter{w: bufio.NewWriterSize(os.Stdout, 4096)}
	a := &app{out: stdout, proxies: map[string]*protocolProxy{}, quit: make(chan struct{})}
	// Say hello first: Kettu cannot tell whether the program started correctly until a
	// line reaches stdout, and the script waits for this before sending requests.
	stdout.line(map[string]any{"type": "hello", "version": version, "pid": os.Getpid()})

	reader := bufio.NewReaderSize(os.Stdin, 64*1024)
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 64*1024), maxLineBytes)
	for scanner.Scan() {
		line := scanner.Bytes()
		req, ok := protocol.ParseRequest(line)
		if !ok {
			continue // unknown or malformed line: ignore
		}
		a.handle(req)
	}
	// Input ended: the plugin was stopped. Stop the proxies and leave by ourselves.
	a.shutdown()
	os.Exit(0)
}

func (a *app) shutdown() {
	a.quitOnce.Do(func() { close(a.quit) })
	a.mu.Lock()
	list := make([]*protocolProxy, 0, len(a.proxies))
	for id, p := range a.proxies {
		list = append(list, p)
		delete(a.proxies, id)
	}
	a.mu.Unlock()
	for _, p := range list {
		if p.cancel != nil {
			p.cancel()
		}
	}
}

func (a *app) reply(id string, ok bool, result any, errText string) {
	a.out.line(protocol.Reply{Type: "reply", ID: id, OK: ok, Result: result, Error: errText})
}

func (a *app) event(id, ev string, listen, upstream string, port int, errText string) {
	a.out.line(map[string]any{"type": "reverse", "id": id, "event": ev, "listen": listen, "upstream": upstream, "port": port, "error": errText})
}

func (a *app) handle(req protocol.Request) {
	switch protocol.CanonicalType(req.Type) {
	case "ping":
		a.reply(req.ID, true, map[string]any{"pong": true, "version": version}, "")
	case "info":
		result, err := infoResult()
		if err != nil {
			a.reply(req.ID, false, nil, err.Error())
			return
		}
		a.reply(req.ID, true, result, "")
	case "probe":
		res := probeHostPort(req.Host, req.Port, time.Duration(clampInt(req.TimeoutMs, 250, 10000, 2000))*time.Millisecond)
		a.reply(req.ID, true, res, "")
	case "reverse":
		a.startReverse(req)
	case "reversestop":
		a.stopReverse(req)
	case "importread":
		res, err := importRead(req.Path, req.MaxBytes)
		if err != nil {
			a.reply(req.ID, false, nil, err.Error())
			return
		}
		a.reply(req.ID, true, res, "")
	case "exportwrite":
		res, err := exportWrite(req.Name, req.Data, req.MaxBytes)
		if err != nil {
			a.reply(req.ID, false, nil, err.Error())
			return
		}
		a.reply(req.ID, true, res, "")
	case "workbuddystatus", "devicetokenstatus":
		if req.Path != "" || req.Name != "" {
			a.reply(req.ID, false, nil, "installation status accepts no path or client override")
			return
		}
		a.reply(req.ID, true, workbuddyStatus(), "")
	case "devicetoken":
		// Old callers must fail closed, regardless of the requested program or SDK.
		a.reply(req.ID, false, nil, "workbuddy_device_proof_unavailable")
	case "shutdown":
		a.reply(req.ID, true, map[string]any{"bye": true}, "")
		go func() {
			time.Sleep(50 * time.Millisecond)
			a.shutdown()
			os.Exit(0)
		}()
	default:
		if req.ID != "" {
			a.reply(req.ID, false, nil, "unknown request type")
		}
	}
}

func clampInt(v, min, max, fallback int) int {
	if v == 0 {
		return fallback
	}
	if v < min {
		return min
	}
	if v > max {
		return max
	}
	return v
}

// infoResult enumerates the host's network interfaces and returns the LAN IPv4 list
// (primary first), the full IPv4 list including loopback, and host/OS metadata.
func infoResult() (protocol.InfoResult, error) {
	hostname, _ := os.Hostname()
	ifaces, err := net.Interfaces()
	if err != nil {
		return protocol.InfoResult{}, err
	}
	list := make([]protocol.Iface, 0, len(ifaces))
	for _, iface := range ifaces {
		addrs, aerr := iface.Addrs()
		if aerr != nil {
			addrs = nil
		}
		list = append(list, protocol.Iface{
			Name:   iface.Name,
			Flags:  iface.Flags,
			MTU:    iface.MTU,
			Addrs:  toNetAddrs(addrs),
			IsLoop: iface.Flags&net.FlagLoopback != 0,
		})
	}
	return buildInfo(hostname, list), nil
}

func buildInfo(hostname string, list []protocol.Iface) protocol.InfoResult {
	lanList := protocol.CollectLANIPv4s(list)
	out := protocol.InfoResult{
		Hostname: hostname,
		OS:       runtime.GOOS,
		Arch:     runtime.GOARCH,
		Version:  version,
	}
	out.LANIPv4 = make([]protocol.IfaceInfo, 0, len(lanList))
	for _, info := range lanList {
		out.Primary = ""
		out.LANIPv4 = append(out.LANIPv4, protocol.IfaceInfo{IP: info.IP, Mask: info.Mask, IfName: info.IfName, IfIndex: info.IfIndex})
	}
	if len(out.LANIPv4) > 0 {
		out.Primary = out.LANIPv4[0].IP
	}
	out.AllIPv4 = allIPv4(list)
	return out
}

func toNetAddrs(addrs []net.Addr) []net.Addr { return addrs }

// allIPv4 lists every IPv4 address on the host (including loopback and public ones),
// for diagnostics and the panel's "all addresses" list (no secrets).
func allIPv4(ifaces []protocol.Iface) []protocol.IfaceInfo {
	out := make([]protocol.IfaceInfo, 0, 4)
	seen := map[string]bool{}
	idx := 0
	for _, iface := range ifaces {
		for _, addr := range iface.Addrs {
			var ip net.IP
			var mask net.IPMask
			switch v := addr.(type) {
			case *net.IPNet:
				ip = v.IP
				mask = v.Mask
			case *net.IPAddr:
				ip = v.IP
			}
			v4 := ip.To4()
			if v4 == nil || v4.IsUnspecified() || v4.IsMulticast() {
				continue
			}
			s := v4.String()
			if seen[s] {
				continue
			}
			seen[s] = true
			info := protocol.IfaceInfo{IP: s, IfName: iface.Name, IfIndex: idx}
			if mask != nil {
				info.Mask = protocol.ParseIPv4Mask(mask)
			}
			out = append(out, info)
			idx++
		}
	}
	return out
}

// probeHostPort checks the plugin's proposed loopback relay port only.
func probeHostPort(host string, port int, timeout time.Duration) protocol.ProbeResult {
	start := time.Now()
	res := protocol.ProbeResult{Host: host, Port: port}
	if host != "127.0.0.1" || port < 1024 || port > 65535 {
		res.Error = "invalid host or port"
		return res
	}
	conn, err := net.DialTimeout("tcp", net.JoinHostPort(host, fmt.Sprint(port)), timeout)
	res.Ms = time.Since(start).Milliseconds()
	if err != nil {
		res.Error = err.Error()
		return res
	}
	_ = conn.Close()
	res.OK = true
	return res
}

func (a *app) startReverse(req protocol.Request) {
	opts := protocol.ReverseOptions{Listen: req.Listen, Upstream: req.Upstream, Token: req.Token}
	if opts.Listen == "" || opts.Upstream == "" || opts.Token == "" {
		a.reply(req.ID, false, nil, "reverse needs listen, upstream and token")
		return
	}
	// One proxy per key; starting again replaces the old one. The request `id` is
	// only for the reply, the `key` names the slot (e.g. "fixed", "fixed-loop").
	a.stopReverse(protocol.Request{Key: req.Key})
	ctx, cancel := context.WithCancel(context.Background())
	key := req.Key
	if key == "" {
		key = "default"
	}
	proxy, err := protocol.Start(ctx, protocol.ReverseOptions{
		Listen:   opts.Listen,
		Upstream: opts.Upstream,
		Token:    opts.Token,
		OnEvent: func(ev protocol.ReverseEvent) {
			// The upstream origin is sent without the secret; the id lets the script
			// tell its LAN proxy apart from the loopback helper.
			a.event(key, ev.Event, ev.Listen, ev.Upstream, ev.Port, ev.Error)
		},
	})
	if err != nil {
		cancel()
		a.reply(req.ID, false, nil, err.Error())
		return
	}
	p := &protocolProxy{listen: opts.Listen, port: proxy.Port(), cancel: func() { _ = proxy.Close(); cancel() }}
	a.mu.Lock()
	a.proxies[key] = p
	a.mu.Unlock()
	a.reply(req.ID, true, protocol.ReverseResult{Listen: opts.Listen, Port: proxy.Port()}, "")
}

func (a *app) stopReverse(req protocol.Request) {
	key := req.Key
	if key == "" {
		key = "default"
	}
	a.mu.Lock()
	p := a.proxies[key]
	delete(a.proxies, key)
	a.mu.Unlock()
	if p != nil && p.cancel != nil {
		p.cancel()
	}
	if req.ID != "" && protocol.CanonicalType(req.Type) == "reversestop" {
		a.reply(req.ID, true, map[string]any{"stopped": true}, "")
	}
}

// importRead accepts only the plugin's own named JSON backups. Reject unrelated
// file names before opening anything and never return partial or binary data.
func importRead(rawPath string, maxBytes int) (protocol.ImportResult, error) {
	path := filepath.FromSlash(strings.TrimSpace(rawPath))
	name := filepath.Base(path)
	if !validExportName(name) || filepath.Clean(path) != path || !plainDirectory(filepath.Dir(path)) {
		return protocol.ImportResult{}, errors.New("select a local workbuddy-accounts backup")
	}
	f, err := openPlainFile(path)
	if err != nil {
		return protocol.ImportResult{}, errors.New("cannot open account backup")
	}
	defer f.Close()
	limit := clampInt(maxBytes, 1, maxImportBytes, maxImportBytes)
	data, err := io.ReadAll(io.LimitReader(f, int64(limit)+1))
	if err != nil || len(data) > limit {
		return protocol.ImportResult{}, errors.New("account backup unreadable or too large")
	}
	var backup struct {
		Format   string
		Version  int
		Accounts []struct{ Site string }
	}
	if !utf8.Valid(data) || json.Unmarshal(data, &backup) != nil || backup.Format != "workbuddy-accounts" ||
		backup.Version != 1 || backup.Accounts == nil {
		return protocol.ImportResult{}, errors.New("invalid WorkBuddy plugin backup")
	}
	for _, row := range backup.Accounts {
		if row.Site != "workbuddy" && row.Site != "workbuddy-ai" {
			return protocol.ImportResult{}, errors.New("unexpected backup account type")
		}
	}
	return protocol.ImportResult{Path: path, Name: name, Size: len(data), Text: string(data)}, nil
}

// exportWrite writes an account export JSON file under the user's Downloads directory.
// The data is bounded, must be valid UTF-8 JSON, and is never logged.
func exportWrite(name, data string, maxBytes int) (protocol.ExportWriteResult, error) {
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return protocol.ExportWriteResult{}, errors.New("cannot determine user home directory")
	}
	return exportWriteAt(home, name, data, maxBytes)
}

// exportWriteAt is the testable core of exportWrite for a given home directory.
func exportWriteAt(home, name, data string, maxBytes int) (protocol.ExportWriteResult, error) {
	limit := maxExportBytes
	if maxBytes > 0 && maxBytes < limit {
		limit = maxBytes
	}
	if len(data) == 0 {
		return protocol.ExportWriteResult{}, errors.New("export data is empty")
	}
	if len(data) > limit {
		return protocol.ExportWriteResult{}, fmt.Errorf("export data is too large (max %d bytes)", limit)
	}
	if !utf8.ValidString(data) {
		return protocol.ExportWriteResult{}, errors.New("export data is not valid UTF-8")
	}
	if !json.Valid([]byte(data)) {
		return protocol.ExportWriteResult{}, errors.New("export data is not valid JSON")
	}
	home = strings.TrimSpace(home)
	if home == "" {
		return protocol.ExportWriteResult{}, errors.New("home directory is required")
	}
	dir, err := filepath.Abs(filepath.Join(home, "Downloads"))
	if err != nil {
		return protocol.ExportWriteResult{}, err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return protocol.ExportWriteResult{}, fmt.Errorf("cannot create Downloads directory: %w", err)
	}
	baseName, err := exportFileName(name)
	if err != nil {
		return protocol.ExportWriteResult{}, err
	}
	target, err := uniqueExportPath(dir, baseName)
	if err != nil {
		return protocol.ExportWriteResult{}, err
	}
	if filepath.Clean(filepath.Dir(target)) != filepath.Clean(dir) {
		return protocol.ExportWriteResult{}, errors.New("invalid export path")
	}
	tmp, err := os.CreateTemp(dir, ".workbuddy-accounts-*.tmp")
	if err != nil {
		return protocol.ExportWriteResult{}, fmt.Errorf("cannot create export file: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	if _, err := io.WriteString(tmp, data); err != nil {
		cleanup()
		return protocol.ExportWriteResult{}, fmt.Errorf("cannot write export file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return protocol.ExportWriteResult{}, fmt.Errorf("cannot close export file: %w", err)
	}
	if err := os.Rename(tmpName, target); err != nil {
		_ = os.Remove(tmpName)
		return protocol.ExportWriteResult{}, fmt.Errorf("cannot save export file: %w", err)
	}
	return protocol.ExportWriteResult{Path: target, Name: filepath.Base(target), Bytes: len(data)}, nil
}

const exportNamePrefix = "workbuddy-accounts-"

func exportFileName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		stamp := time.Now().In(time.FixedZone("CST", 8*3600)).Format("20060102-150405")
		name = exportNamePrefix + stamp + ".json"
	}
	if !validExportName(name) {
		return "", errors.New("export name must be workbuddy-accounts-YYYYMMDD-HHmmss.json")
	}
	return name, nil
}

func validExportName(name string) bool {
	if name != filepath.Base(name) || strings.ContainsAny(name, `/\`) || strings.Contains(name, "..") {
		return false
	}
	if !strings.HasPrefix(name, exportNamePrefix) || !strings.HasSuffix(name, ".json") {
		return false
	}
	stem := strings.TrimSuffix(strings.TrimPrefix(name, exportNamePrefix), ".json")
	parts := strings.Split(stem, "-")
	if len(parts) != 2 && len(parts) != 3 {
		return false
	}
	if len(parts[0]) != 8 || !allDigits(parts[0]) || len(parts[1]) != 6 || !allDigits(parts[1]) {
		return false
	}
	if len(parts) == 3 && (len(parts[2]) < 1 || len(parts[2]) > 2 || !allDigits(parts[2])) {
		return false
	}
	return true
}

func allDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func uniqueExportPath(dir, baseName string) (string, error) {
	stem := strings.TrimSuffix(baseName, ".json")
	for i := 1; i <= 99; i++ {
		name := baseName
		if i > 1 {
			name = fmt.Sprintf("%s-%d.json", stem, i)
		}
		target := filepath.Join(dir, name)
		if _, err := os.Lstat(target); errors.Is(err, os.ErrNotExist) {
			return target, nil
		} else if err != nil {
			return "", err
		}
	}
	return "", errors.New("too many exports with the same name; try again in a second")
}
