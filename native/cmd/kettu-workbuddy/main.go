package main

import (
	"bufio"
	"bytes"
	"context"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"

	"kettu-workbuddy/native/protocol"
)

const version = "0.5.19"

// maxLineBytes is the largest request line accepted from stdin (the host caps
// native.send at 1 MB of JSON; leave room for the newline).
const maxLineBytes = 1024 * 1024

// maxImportBytes bounds a file read through `importRead` (account export files are
// tiny JSON/text; larger files are refused).
const maxImportBytes = 2 * 1024 * 1024

// maxExportBytes bounds the account JSON accepted by `exportWrite`.
const maxExportBytes = 512 * 1024

// maxScanCandidates bounds how many candidate files `scanAuto` returns.
const maxScanCandidates = 24

// maxScanExports bounds how many recent export files are offered from Downloads.
const maxScanExports = 8

// maxScanDirEntries bounds the entries inspected per fixed candidate directory.
const maxScanDirEntries = 256

type app struct {
	mu       sync.Mutex
	out      *syncWriter
	proxies  map[string]*protocolProxy
	chats    map[string]*cliTurn
	chatWG   sync.WaitGroup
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
	for _, chat := range a.chats {
		chat.cancel()
	}
	list := make([]*protocolProxy, 0, len(a.proxies))
	for id, p := range a.proxies {
		list = append(list, p)
		delete(a.proxies, id)
	}
	a.mu.Unlock()
	a.chatWG.Wait()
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
	case "cliavailable":
		_, _, err := cliInstall()
		a.reply(req.ID, true, cliReply{Ready: err == nil}, "")
	case "clilogin", "cliforget", "clicheck", "clicatalog", "cliopen", "clipart", "clisend", "cliread", "clicancel":
		a.handleCLI(req, startCodeBuddy)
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
	case "scanauto":
		res, err := scanAuto(req.MaxCandidates)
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
	case "stateadopt":
		res, err := stateAdopt(req.MaxBytes)
		if err != nil {
			a.reply(req.ID, false, nil, err.Error())
			return
		}
		a.reply(req.ID, true, res, "")
	case "devicetokenstatus":
		a.reply(req.ID, true, deviceTokenStatus(), "")
	case "devicetoken":
		res, err := deviceToken(req.Path, req.Name, req.TimeoutMs)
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

const maxDeviceTokenBytes = 512 * 1024

type workbuddyInstall struct {
	electron string
	sdk      string
	client   string
}

func (install workbuddyInstall) matchesDeviceClient(client, sdk string) bool {
	return install.client == client && (sdk == "" || samePath(install.sdk, sdk))
}

// deviceToken runs the shipped feeder through the official WorkBuddy Electron binary in
// Node mode, using the SDK that install already carries. Nothing is downloaded or faked.
func deviceToken(sdkArg, client string, timeoutMs int) (protocol.DeviceTokenResult, error) {
	if timeoutMs < 2000 || timeoutMs > 60000 {
		timeoutMs = 20000
	}
	if client == "" {
		client = "workbuddy"
	}
	script, err := deviceTokenScript()
	if err != nil {
		return protocol.DeviceTokenResult{}, err
	}
	installs := findWorkbuddyInstalls()
	if len(installs) == 0 {
		return protocol.DeviceTokenResult{}, errors.New("未找到本机 WorkBuddy 客户端，无法生成设备令牌")
	}
	var lastErr error
	tried := 0
	for _, install := range installs {
		if !install.matchesDeviceClient(client, sdkArg) {
			continue
		}
		tried++
		res, runErr := runDeviceToken(install, script, timeoutMs)
		if runErr == nil {
			return res, nil
		}
		lastErr = runErr
	}
	if tried == 0 {
		return protocol.DeviceTokenResult{}, errors.New("未找到匹配客户端的 Turing SDK")
	}
	return protocol.DeviceTokenResult{}, lastErr
}

func samePath(a, b string) bool {
	left, err1 := filepath.Abs(a)
	right, err2 := filepath.Abs(b)
	if err1 != nil || err2 != nil {
		return filepath.Clean(a) == filepath.Clean(b)
	}
	return strings.EqualFold(filepath.Clean(left), filepath.Clean(right))
}

// deviceTokenScript is embedded so a Marketplace install needs no extra folder.
//
//go:embed device_token.cjs
var deviceTokenScriptSource string

func deviceTokenScript() (string, error) {
	base, err := os.UserCacheDir()
	if err != nil || strings.TrimSpace(base) == "" {
		base = os.TempDir()
	}
	dir := filepath.Join(base, "kettu-workbuddy")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	target := filepath.Join(dir, "device-token-"+version+".cjs")
	info, statErr := os.Stat(target)
	if statErr == nil && !info.IsDir() && info.Size() == int64(len(deviceTokenScriptSource)) {
		return target, nil
	}
	if err := os.WriteFile(target, []byte(deviceTokenScriptSource), 0o600); err != nil {
		return "", err
	}
	return target, nil
}

// findWorkbuddyInstalls returns official clients that ship a Turing SDK: the WorkBuddy desktop
// app, and a CodeBuddy CLI installed by Kettu under ~/.kettu/harnesses/codebuddy.
func findWorkbuddyInstalls() []workbuddyInstall {
	out := make([]workbuddyInstall, 0, 4)
	seen := map[string]bool{}
	var roots []string
	for _, env := range []string{"LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"} {
		base := strings.TrimSpace(os.Getenv(env))
		if base == "" {
			continue
		}
		for _, name := range []string{"WorkBuddy", "WorkBuddy AI", "WorkBuddyAI"} {
			for _, dir := range []string{filepath.Join(base, "Programs", name), filepath.Join(base, name)} {
				key := strings.ToLower(filepath.Clean(dir))
				if seen[key] {
					continue
				}
				seen[key] = true
				roots = append(roots, dir)
			}
		}
	}
	for _, root := range roots {
		sdk := filepath.Join(root, "resources", "app.asar.unpacked", "native", "turing-sdk")
		if !hasTuringEntry(sdk) {
			continue
		}
		electron := ""
		for _, name := range []string{"WorkBuddy-app.exe", "WorkBuddy.exe", "WorkBuddyAI.exe", "WorkBuddy AI.exe"} {
			candidate := filepath.Join(root, name)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				electron = candidate
				break
			}
		}
		if electron == "" {
			continue
		}
		out = append(out, workbuddyInstall{electron: electron, sdk: sdk, client: "workbuddy"})
	}
	// CodeBuddy CLI installed by Kettu: ~/.kettu/harnesses/codebuddy/<version>/node_modules/@tencent-ai/codebuddy-code/vendor/turing/<arch>
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		node := nodeProgram()
		if node != "" {
			base := filepath.Join(home, ".kettu", "harnesses")
			for _, product := range []string{"codebuddy", "codebuddy-cn", "codebuddy-cli"} {
				versions, readErr := os.ReadDir(filepath.Join(base, product))
				if readErr != nil {
					continue
				}
				for _, version := range versions {
					if !version.IsDir() {
						continue
					}
					pkg := filepath.Join(base, product, version.Name(), "node_modules", "@tencent-ai", "codebuddy-code")
					for _, arch := range []string{"win32-x64", "win32-arm64"} {
						sdk := filepath.Join(pkg, "vendor", "turing", arch)
						if !hasTuringEntry(sdk) {
							continue
						}
						out = append(out, workbuddyInstall{electron: node, sdk: sdk, client: "cli"})
					}
				}
			}
		}
	}
	return out
}

// nodeProgram finds a Node runtime for the CodeBuddy CLI SDK.
func nodeProgram() string {
	if path, err := exec.LookPath("node"); err == nil && path != "" {
		return path
	}
	for _, env := range []string{"ProgramFiles", "LOCALAPPDATA"} {
		base := strings.TrimSpace(os.Getenv(env))
		if base == "" {
			continue
		}
		for _, rel := range []string{filepath.Join("nodejs", "node.exe"), filepath.Join("Programs", "nodejs", "node.exe")} {
			candidate := filepath.Join(base, rel)
			if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
				return candidate
			}
		}
	}
	return ""
}

// deviceTokenStatus lists the official clients this computer can use, without generating a token.
func deviceTokenStatus() map[string]any {
	installs := findWorkbuddyInstalls()
	rows := make([]map[string]any, 0, len(installs))
	for _, install := range installs {
		rows = append(rows, map[string]any{"client": install.client, "sdk": install.sdk, "program": install.electron})
	}
	return map[string]any{"found": rows, "count": len(rows)}
}

func hasTuringEntry(dir string) bool {
	for _, name := range []string{"index.cjs", "turing_sdk.node", filepath.Join("build", "Release", "turing_sdk.node")} {
		if info, err := os.Stat(filepath.Join(dir, name)); err == nil && !info.IsDir() {
			return true
		}
	}
	return false
}

func runDeviceToken(install workbuddyInstall, script string, timeoutMs int) (protocol.DeviceTokenResult, error) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(timeoutMs+8000)*time.Millisecond)
	defer cancel()
	cmd := exec.CommandContext(ctx, install.electron, script, "--sdk", install.sdk, "--client", install.client, "--timeout-ms", strconv.Itoa(timeoutMs))
	cmd.Env = append(os.Environ(), "ELECTRON_RUN_AS_NODE=1")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		reason := strings.TrimSpace(stderr.String())
		if len(reason) > 300 {
			reason = reason[:300]
		}
		if reason == "" {
			reason = err.Error()
		}
		return protocol.DeviceTokenResult{}, fmt.Errorf("生成设备令牌失败：%s", reason)
	}
	if stdout.Len() == 0 || stdout.Len() > maxDeviceTokenBytes {
		return protocol.DeviceTokenResult{}, errors.New("设备令牌输出为空或过大")
	}
	var parsed struct {
		Token string `json:"token"`
		Bytes int    `json:"bytes"`
	}
	if err := json.Unmarshal(stdout.Bytes(), &parsed); err != nil {
		return protocol.DeviceTokenResult{}, errors.New("设备令牌输出不是有效 JSON")
	}
	token := strings.TrimSpace(parsed.Token)
	if token == "" || len(token) > 131072 {
		return protocol.DeviceTokenResult{}, errors.New("设备令牌为空或超过 128 KiB")
	}
	for _, r := range token {
		if r < 0x21 || r > 0x7e {
			return protocol.DeviceTokenResult{}, errors.New("设备令牌含不可见字符")
		}
	}
	return protocol.DeviceTokenResult{Ready: true, Bytes: len(token), SDK: install.sdk, Client: install.client, Token: token}, nil
}

const maxAdoptStorageBytes = 8 * 1024 * 1024

// stateAdopt returns the account records of the newest kettu-workbuddy install under
// Kettu's plugin storage that still has accounts. It is read-only and bounded, used once
// when a freshly installed plugin id finds its own storage empty.
func stateAdopt(maxBytes int) (protocol.StateAdoptResult, error) {
	cfg, err := os.UserConfigDir()
	if err != nil {
		return protocol.StateAdoptResult{}, err
	}
	return stateAdoptAt(filepath.Join(cfg, "Kettu", "marketplace", "kettu-plugins"), maxBytes)
}

// stateAdoptAt is the testable core of stateAdopt for a given plugin storage root.
func stateAdoptAt(root string, maxBytes int) (protocol.StateAdoptResult, error) {
	limit := maxAdoptStorageBytes
	if maxBytes > 0 && maxBytes < limit {
		limit = maxBytes
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		if os.IsNotExist(err) {
			return protocol.StateAdoptResult{}, nil
		}
		return protocol.StateAdoptResult{}, err
	}
	type candidate struct {
		from   string
		values map[string]json.RawMessage
		count  int
		mtime  time.Time
	}
	var best *candidate
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		dir := filepath.Join(root, entry.Name())
		if !isWorkbuddyPluginDir(dir) {
			continue
		}
		storage := filepath.Join(dir, "storage.json")
		info, statErr := os.Stat(storage)
		if statErr != nil || info.IsDir() || info.Size() <= 2 || info.Size() > int64(limit) {
			continue
		}
		raw, readErr := os.ReadFile(storage)
		if readErr != nil {
			continue
		}
		var all map[string]json.RawMessage
		if json.Unmarshal(raw, &all) != nil {
			continue
		}
		index, ok := all["account-index"]
		if !ok {
			continue
		}
		var ids []string
		if json.Unmarshal(index, &ids) != nil || len(ids) == 0 {
			continue
		}
		values := map[string]json.RawMessage{"account-index": index}
		for _, id := range ids {
			if id == "" || strings.ContainsAny(id, "/\\ ") {
				continue
			}
			if value, found := all["account:"+id]; found {
				values["account:"+id] = value
			}
		}
		if len(values) <= 1 {
			continue
		}
		count := len(values) - 1
		if best == nil || count > best.count || (count == best.count && info.ModTime().After(best.mtime)) {
			best = &candidate{from: storage, values: values, count: count, mtime: info.ModTime()}
		}
	}
	if best == nil {
		return protocol.StateAdoptResult{}, nil
	}
	return protocol.StateAdoptResult{Found: true, From: best.from, Count: best.count, Values: best.values}, nil
}

// isWorkbuddyPluginDir reports whether dir holds a kettu-workbuddy install, so storage of
// any other plugin is never read.
func isWorkbuddyPluginDir(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), "v-") {
			continue
		}
		raw, readErr := os.ReadFile(filepath.Join(dir, entry.Name(), "plugin.json"))
		if readErr != nil || len(raw) > 2*1024*1024 {
			continue
		}
		var meta struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(raw, &meta) != nil {
			continue
		}
		if meta.Name == "kettu-workbuddy" {
			return true
		}
	}
	return false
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

// scanAuto lists bounded local WorkBuddy credential and export candidates.
// It only inspects fixed, well-known locations and returns metadata (no file contents).
func scanAuto(maxCandidates int) (protocol.ScanResult, error) {
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return protocol.ScanResult{}, errors.New("cannot determine user home directory")
	}
	limit := maxCandidates
	if limit <= 0 {
		limit = 12
	}
	if limit > maxScanCandidates {
		limit = maxScanCandidates
	}
	return scanAutoAt(runtime.GOOS, home, os.Getenv("LOCALAPPDATA"), limit), nil
}

// scanAutoAt is the testable core of scanAuto for a given home and platform.
func scanAutoAt(goos, home, localAppData string, limit int) protocol.ScanResult {
	res := protocol.ScanResult{}
	home = strings.TrimSpace(home)
	if home == "" || limit <= 0 {
		return res
	}
	home = filepath.Clean(home)
	if limit > maxScanCandidates {
		limit = maxScanCandidates
	}
	seenDirs := map[string]bool{}
	seenFiles := map[string]bool{}
	var creds []protocol.ScanCandidate
	for _, dir := range scanCredentialDirs(goos, home, strings.TrimSpace(localAppData)) {
		dirKey := strings.ToLower(dir)
		if seenDirs[dirKey] {
			continue
		}
		seenDirs[dirKey] = true
		res.Searched++
		entries, err := os.ReadDir(dir)
		if err != nil {
			continue
		}
		for i, entry := range entries {
			if i >= maxScanDirEntries {
				break
			}
			name := entry.Name()
			if entry.IsDir() || !scanCredentialFileName(name) {
				continue
			}
			cand, ok := scanCandidateFile(dir, name, "credential")
			if !ok {
				res.Skipped++
				continue
			}
			key := strings.ToLower(cand.Path)
			if seenFiles[key] {
				continue
			}
			seenFiles[key] = true
			creds = append(creds, cand)
		}
	}
	sort.SliceStable(creds, func(i, j int) bool {
		if creds[i].MTime != creds[j].MTime {
			return creds[i].MTime > creds[j].MTime
		}
		return creds[i].Path < creds[j].Path
	})

	downloads := filepath.Join(home, "Downloads")
	res.Searched++
	var exports []protocol.ScanCandidate
	if entries, err := os.ReadDir(downloads); err == nil {
		for i, entry := range entries {
			if i >= maxScanDirEntries {
				break
			}
			name := entry.Name()
			if entry.IsDir() || !scanExportFileName(name) {
				continue
			}
			cand, ok := scanCandidateFile(downloads, name, "export")
			if !ok {
				res.Skipped++
				continue
			}
			key := strings.ToLower(cand.Path)
			if seenFiles[key] {
				continue
			}
			seenFiles[key] = true
			exports = append(exports, cand)
		}
	}
	sort.SliceStable(exports, func(i, j int) bool {
		if exports[i].MTime != exports[j].MTime {
			return exports[i].MTime > exports[j].MTime
		}
		return exports[i].Path < exports[j].Path
	})
	if len(exports) > maxScanExports {
		exports = exports[:maxScanExports]
	}

	res.Candidates = make([]protocol.ScanCandidate, 0, limit)
	for _, cand := range creds {
		if len(res.Candidates) >= limit {
			break
		}
		res.Candidates = append(res.Candidates, cand)
	}
	for _, cand := range exports {
		if len(res.Candidates) >= limit {
			break
		}
		res.Candidates = append(res.Candidates, cand)
	}
	return res
}

// scanCredentialDirs lists the fixed directories where the WorkBuddy desktop client
// and CLI may keep credentials (same layout as workbuddy2api-hub's desktop scan).
func scanCredentialDirs(goos, home, localAppData string) []string {
	var dirs []string
	add := func(p string) {
		p = strings.TrimSpace(p)
		if p != "" {
			dirs = append(dirs, filepath.Clean(p))
		}
	}
	add(filepath.Join(home, ".workbuddy", "auth"))
	add(filepath.Join(home, ".workbuddy-ai", "auth"))
	add(filepath.Join(home, ".workbuddy"))
	add(filepath.Join(home, ".workbuddy-ai"))
	switch goos {
	case "windows":
		local := strings.TrimSpace(localAppData)
		if local == "" {
			local = filepath.Join(home, "AppData", "Local")
		}
		roaming := filepath.Join(home, "AppData", "Roaming")
		for _, app := range []string{"CodeBuddyExtension", "WorkBuddy", "CodeBuddy"} {
			add(filepath.Join(local, app, "Data", "Public", "auth"))
			add(filepath.Join(local, app, "auth"))
			add(filepath.Join(roaming, app, "Data", "Public", "auth"))
			add(filepath.Join(roaming, app, "auth"))
		}
	case "darwin":
		base := filepath.Join(home, "Library", "Application Support")
		for _, app := range []string{"CodeBuddyExtension", "WorkBuddy", "CodeBuddy"} {
			add(filepath.Join(base, app, "Data", "Public", "auth"))
			add(filepath.Join(base, app, "auth"))
		}
	default:
		base := filepath.Join(home, ".local", "share")
		for _, app := range []string{"CodeBuddyExtension", "WorkBuddy", "CodeBuddy"} {
			add(filepath.Join(base, app, "Data", "Public", "auth"))
			add(filepath.Join(base, app, "auth"))
			add(filepath.Join(home, ".config", strings.ToLower(app), "auth"))
			add(filepath.Join(home, ".config", strings.ToLower(app)))
		}
	}
	return dirs
}

func scanCredentialFileName(name string) bool {
	if strings.TrimSpace(name) == "" || strings.HasPrefix(name, ".") {
		return false
	}
	lower := strings.ToLower(name)
	if strings.HasSuffix(lower, ".info") {
		return true
	}
	switch lower {
	case "auth.json", "accounts.json", "credentials.json", "account.json", "workbuddy-auth.json", "workbuddy-accounts.json":
		return true
	}
	return strings.HasSuffix(lower, ".json") &&
		(strings.Contains(lower, "workbuddy") || strings.Contains(lower, "codebuddy")) &&
		(strings.Contains(lower, "auth") || strings.Contains(lower, "account") || strings.Contains(lower, "credential"))
}

func scanExportFileName(name string) bool {
	if strings.TrimSpace(name) == "" || strings.HasPrefix(name, ".") {
		return false
	}
	lower := strings.ToLower(name)
	if !strings.HasSuffix(lower, ".json") {
		return false
	}
	return strings.HasPrefix(lower, "workbuddy-accounts") || strings.HasPrefix(lower, "workbuddy_accounts") ||
		(strings.Contains(lower, "workbuddy") && strings.Contains(lower, "account"))
}

func scanSiteHint(name string) string {
	lower := strings.ToLower(name)
	if strings.Contains(lower, "workbuddy-desktop-ai") || strings.Contains(lower, "workbuddy-ai") ||
		strings.Contains(lower, "-ai.") || strings.Contains(lower, "_ai.") {
		return "workbuddy-ai"
	}
	if strings.Contains(lower, "workbuddy") || strings.Contains(lower, "codebuddy") {
		return "workbuddy"
	}
	return ""
}

func scanCandidateFile(dir, name, kind string) (protocol.ScanCandidate, bool) {
	path := filepath.Join(dir, name)
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxImportBytes {
		return protocol.ScanCandidate{}, false
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		abs = path
	}
	site := ""
	if kind == "credential" {
		site = scanSiteHint(name)
	}
	return protocol.ScanCandidate{
		Path:  abs,
		Name:  name,
		Kind:  kind,
		Site:  site,
		Size:  info.Size(),
		MTime: info.ModTime().UnixMilli(),
	}, true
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

// compile-time check that json is used (Reserved for future structured messages).
var _ = json.Marshal
