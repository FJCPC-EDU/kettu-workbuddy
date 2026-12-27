package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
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

const version = "0.5.2"

// maxLineBytes is the largest request line accepted from stdin (the host caps
// native.send at 1 MB of JSON; leave room for the newline).
const maxLineBytes = 1024 * 1024

// maxImportBytes bounds a file read through `importRead` (account export files are
// tiny JSON/text; larger files are refused).
const maxImportBytes = 2 * 1024 * 1024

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
	case "shutdown":
		a.reply(req.ID, true, map[string]any{"bye": true}, "")
		go func() {
			time.Sleep(50 * time.Millisecond)
			a.shutdown()
			os.Exit(0)
		}()
	default:
		// Unknown request types are ignored, so the script can learn new ones first.
		if req.ID != "" {
			a.reply(req.ID, false, nil, "unknown request type: "+req.Type)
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

// probeHostPort checks whether a TCP connection to host:port succeeds within timeout.
func probeHostPort(host string, port int, timeout time.Duration) protocol.ProbeResult {
	start := time.Now()
	res := protocol.ProbeResult{Host: host, Port: port}
	if host == "" || port < 1 || port > 65535 {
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

// importRead reads a local file the user explicitly picked (read-only, bounded).
// UTF-8 text is returned as text; binary content is base64. The path is limited to
// regular files; directories, devices and huge files are refused.
func importRead(rawPath string, maxBytes int) (protocol.ImportResult, error) {
	path := strings.TrimSpace(rawPath)
	if path == "" {
		return protocol.ImportResult{}, errors.New("path is required")
	}
	if !filepath.IsAbs(path) {
		return protocol.ImportResult{}, errors.New("path must be absolute")
	}
	limit := maxImportBytes
	if maxBytes > 0 && maxBytes < limit {
		limit = maxBytes
	}
	info, err := os.Stat(path)
	if err != nil {
		return protocol.ImportResult{}, err
	}
	if !info.Mode().IsRegular() {
		return protocol.ImportResult{}, errors.New("not a regular file")
	}
	if info.Size() > int64(limit) {
		return protocol.ImportResult{}, fmt.Errorf("file is too large (max %d bytes)", limit)
	}
	f, err := os.Open(path)
	if err != nil {
		return protocol.ImportResult{}, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, int64(limit)+1))
	if err != nil {
		return protocol.ImportResult{}, err
	}
	truncated := false
	if len(data) > limit {
		data = data[:limit]
		truncated = true
	}
	res := protocol.ImportResult{Path: path, Name: filepath.Base(path), Size: len(data), Truncated: truncated}
	if utf8.Valid(data) && bytes.IndexByte(data, 0) < 0 {
		res.Text = string(data)
	} else {
		res.Base64 = base64.StdEncoding.EncodeToString(data)
	}
	return res, nil
}

// compile-time check that json is used (Reserved for future structured messages).
var _ = json.Marshal
