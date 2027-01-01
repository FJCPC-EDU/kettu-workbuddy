// Package reverse implements the kettu-workbuddy native companion's local reverse
// proxy. It listens on a fixed local address (127.0.0.1:<port>, or 0.0.0.0:<port>
// when the user allows LAN access) and forwards every request to the Kettu plugin
// listener, which owns the secret path and all relay logic.
//
// Why this exists: Kettu's `network.listen` always exposes the plugin at
// http://<host>:<port>/<random-secret>/..., and the script cannot learn that secret
// or choose the URL. The companion is started by Kettu with no arguments and shells
// out through stdin/stdout JSON lines; the script sends it the upstream origin and
// the secret as an `X-WB-Relay-Secret` header. The public URL stays the user-facing
// http://<LAN-IP>:57675/workbuddy/v1/... while the secret never leaves the process.
//
// Security:
//   - The companion never sees account tokens; only the plugin listener's secret
//     (kept in memory, never written to logs).
//   - The plugin's user key (Bearer / X-API-Key) is still checked by the script for
//     /workbuddy/... on the proxied path, exactly as on the listener.
//   - On 0.0.0.0 the native listener refuses non-private source addresses, mirroring
//     Kettu's own listener.
//   - The proxy only forwards to the configured loopback upstream; it is not an open
//     proxy (Host / X-Forwarded-Host are not used for routing).
package protocol

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// maxBodyBytes is the request body cap the plugin relay already enforces (4 MB); the
// proxy refuses larger bodies early so a LAN client cannot tie up memory.
const maxBodyBytes = 4*1024*1024 + 64*1024

// ReverseOptions configures one reverse proxy listener.
type ReverseOptions struct {
	// Listen is the local address the proxy binds: "127.0.0.1:57675" or "0.0.0.0:57675".
	Listen string
	// Upstream is the Kettu listener origin, e.g. "http://127.0.0.1:57675".
	Upstream string
	// Token is the listener secret path segment (no slashes). It is sent to the
	// upstream as the X-WB-Relay-Secret header; never logged.
	Token string
	// OnEvent reports lifecycle events (listening / error / stopped) to the script.
	OnEvent func(ReverseEvent)
}

// ReverseEvent is a lifecycle notification delivered to the script.
type ReverseEvent struct {
	Event    string
	Listen   string
	Upstream string
	Port     int
	Error    string
}

// Proxy is a running reverse proxy listener.
type Proxy struct {
	opts ReverseOptions
	srv  *http.Server
	ln   net.Listener
	port int

	closeOnce sync.Once
}

// ValidateListen checks that addr is "host:port" with host 127.0.0.1, one specific
// local IPv4 address or 0.0.0.0 and a port in 1024-65535 (or 0 for tests, which binds
// any free port).
func ValidateListen(addr string) error {
	host, portStr, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("listen address must be host:port: %w", err)
	}
	if host != "127.0.0.1" && host != "0.0.0.0" {
		// Only private / CGNAT / link-local IPv4 addresses may be bound for LAN access:
		// a public address is not a LAN interface and would expose the proxy too widely.
		ip := net.ParseIP(host).To4()
		if ip == nil || !(ip[0] == 10 || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31) || (ip[0] == 192 && ip[1] == 168) || (ip[0] == 100 && ip[1] >= 64 && ip[1] <= 127) || (ip[0] == 169 && ip[1] == 254)) {
			return fmt.Errorf("listen host must be 127.0.0.1, one local IPv4 address or 0.0.0.0, got %q", host)
		}
	}
	port, err := net.LookupPort("tcp", portStr)
	if err != nil || port < 0 || port > 65535 {
		return fmt.Errorf("listen port must be 1024-65535, got %q", portStr)
	}
	if port != 0 && port < 1024 {
		return fmt.Errorf("listen port must be 1024-65535, got %q", portStr)
	}
	return nil
}

// ValidateUpstream checks that upstream is an http(s) URL pointing at loopback.
func ValidateUpstream(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("invalid upstream URL: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, fmt.Errorf("upstream must be http or https")
	}
	host := u.Hostname()
	if host != "127.0.0.1" && host != "localhost" && host != "::1" {
		return nil, fmt.Errorf("upstream must be loopback")
	}
	if u.Port() == "" {
		return nil, fmt.Errorf("upstream must include a port")
	}
	return u, nil
}

// Start binds the proxy and begins serving. It returns once the socket is bound;
// a bind error is returned synchronously (the caller reports it as an event).
func Start(ctx context.Context, opts ReverseOptions) (*Proxy, error) {
	if err := ValidateListen(opts.Listen); err != nil {
		return nil, err
	}
	upstream, err := ValidateUpstream(opts.Upstream)
	if err != nil {
		return nil, err
	}
	if opts.Token == "" {
		return nil, errors.New("missing listener token")
	}
	_, _, _ = net.SplitHostPort(opts.Listen)
	ln, err := net.Listen("tcp", opts.Listen)
	if err != nil {
		return nil, err
	}
	tcpAddr, ok := ln.Addr().(*net.TCPAddr)
	if !ok {
		_ = ln.Close()
		return nil, errors.New("unexpected listener address type")
	}
	p := &Proxy{opts: opts, ln: ln, port: tcpAddr.Port}
	transport := &http.Transport{
		Proxy:               nil, // never follow system proxies for loopback
		DialContext:         (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		MaxIdleConns:        64,
		MaxIdleConnsPerHost: 32,
		IdleConnTimeout:     90 * time.Second,
		DisableCompression:  true, // pass the client's Accept-Encoding through untouched
		ForceAttemptHTTP2:   false,
	}
	p.srv = &http.Server{
		Handler:           p.handler(upstream, transport),
		ReadHeaderTimeout: 15 * time.Second,
		IdleTimeout:       120 * time.Second,
		// No WriteTimeout: SSE streams and long media generations stay open.
		ErrorLog: nil,
		ConnContext: func(ctx context.Context, c net.Conn) context.Context {
			return context.WithValue(ctx, remoteAddrKey{}, c.RemoteAddr())
		},
	}
	go func() {
		err := p.srv.Serve(ln)
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			p.emit(ReverseEvent{Event: "error", Listen: p.opts.Listen, Upstream: originOf(upstream), Port: p.port, Error: "serve: " + err.Error()})
		}
		p.emit(ReverseEvent{Event: "stopped", Listen: p.opts.Listen, Upstream: originOf(upstream), Port: p.port})
	}()
	p.emit(ReverseEvent{Event: "listening", Listen: p.opts.Listen, Upstream: originOf(upstream), Port: p.port})
	_ = ctx
	return p, nil
}

type remoteAddrKey struct{}

// Port returns the bound TCP port.
func (p *Proxy) Port() int { return p.port }

// Close stops accepting and drains active requests.
func (p *Proxy) Close() error {
	var err error
	p.closeOnce.Do(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		err = p.srv.Shutdown(ctx)
		_ = p.srv.Close()
	})
	return err
}

func (p *Proxy) emit(ev ReverseEvent) {
	if p.opts.OnEvent != nil {
		p.opts.OnEvent(ev)
	}
}

func originOf(u *url.URL) string { return u.Scheme + "://" + u.Host }

// IsLoopback reports whether a remote address string is loopback.
func IsLoopback(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	host = strings.Trim(host, "[]")
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// IsPrivateLAN reports whether addr is a private/CGNAT/link-local IPv4 address,
// the same set Kettu's own listener accepts when LAN access is on.
func IsPrivateLAN(addr string) bool {
	host, _, err := net.SplitHostPort(addr)
	if err != nil {
		host = addr
	}
	host = strings.Trim(host, "[]")
	ip := net.ParseIP(host).To4()
	if ip == nil {
		return false
	}
	switch {
	case ip[0] == 10:
		return true
	case ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31:
		return true
	case ip[0] == 192 && ip[1] == 168:
		return true
	case ip[0] == 100 && ip[1] >= 64 && ip[1] <= 127:
		return true
	case ip[0] == 169 && ip[1] == 254:
		return true
	}
	return false
}

func writePlain(w http.ResponseWriter, status int, body string) {
	w.Header().Set("content-type", "text/plain; charset=utf-8")
	w.Header().Set("cache-control", "no-store")
	w.Header().Set("x-content-type-options", "nosniff")
	w.Header().Set("connection", "close")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}

func (p *Proxy) handler(upstream *url.URL, transport *http.Transport) http.Handler {
	bindHost, _, _ := net.SplitHostPort(p.opts.Listen)
	// A proxy bound to a specific LAN IPv4 address is reachable from the LAN, just as
	// 0.0.0.0 is; both forward the real client address and enforce the private-range
	// source check. Only the 127.0.0.1 bind is loopback-only.
	allowLAN := bindHost != "127.0.0.1"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Source address check when exposed to the LAN: loopback and private LAN
		// addresses only, mirroring Kettu's listener. This runs before the secret is
		// added: only this proxy itself may set X-WB-Relay-Secret on the forwarded hop.
		if allowLAN {
			remote, _ := r.Context().Value(remoteAddrKey{}).(net.Addr)
			addr := ""
			if remote != nil {
				addr = remote.String()
			}
			if !IsLoopback(addr) && !IsPrivateLAN(addr) {
				writePlain(w, 403, "Forbidden.")
				return
			}
		}
		// The upstream is the Kettu listener, which requires its secret as the FIRST
		// path segment. The proxy re-adds it, so the user-facing URL has no random
		// segment:
		//   - /workbuddy/v1/...  becomes  /<secret>/workbuddy/v1/...   (the fixed path)
		//   - public health checks and legacy keyed /u/... routes also get the prefix
		//   - a path that already starts with /<secret>/ passes through unchanged
		//     (the legacy listener URLs keep working through the proxy too).
		path := r.URL.Path
		if path == "" {
			path = "/"
		}
		secretPrefix := "/" + p.opts.Token
		if path != secretPrefix && !strings.HasPrefix(path, secretPrefix+"/") {
			// Never add the listener secret to an unauthenticated raw model
			// request. Only health and paths with their own key check can
			// omit the original listener prefix.
			if path != "/health" && path != "/v1/health" && !strings.HasPrefix(path, "/workbuddy/") && !strings.HasPrefix(path, "/u/") {
				if strings.HasPrefix(path, "/v1/") {
					writePlain(w, http.StatusUnauthorized, "Listener address or access key required.")
				} else {
					writePlain(w, http.StatusNotFound, "Not found.")
				}
				return
			}
			path = secretPrefix + path
		}
		target := upstream.Path + path
		if r.URL.RawQuery != "" {
			target += "?" + r.URL.RawQuery
		}
		outURL := *upstream
		outURL.Path = ""
		outURL.RawQuery = ""
		outURL.Fragment = ""
		req, err := http.NewRequestWithContext(r.Context(), r.Method, outURL.String()+target, r.Body)
		if err != nil {
			writePlain(w, 502, "Bad gateway.")
			return
		}
		// Forward headers except hop-by-hop ones, the proxy's own internal headers and
		// client-supplied forwarding headers; Host is rewritten to the upstream.
		if r.ContentLength > maxBodyBytes {
			writePlain(w, 413, "Request body is too large (max 4 MB).")
			return
		}
		body := http.MaxBytesReader(w, r.Body, maxBodyBytes+1)
		// Forward headers except hop-by-hop ones, the proxy's internal secret header,
		// client-supplied forwarding headers (recomputed below) and Host (rewritten).
		for name, values := range r.Header {
			lower := strings.ToLower(name)
			if isHopByHop(lower) || lower == "x-wb-relay-secret" || lower == "x-forwarded-for" || lower == "x-real-ip" || lower == "host" {
				continue
			}
			for _, v := range values {
				req.Header.Add(name, v)
			}
		}
		req.Host = upstream.Host
		req.Body = body
		req.ContentLength = r.ContentLength
		req.Header.Set("X-WB-Relay-Secret", p.opts.Token)
		// A proxy bound to a LAN interface forwards the real client address (and only
		// that proxy enforces the private-range source check). The 127.0.0.1 bound
		// proxy is loopback-only and sends the loopback address itself.
		if allowLAN {
			if ip := clientIP(r); ip != "" {
				req.Header.Set("X-Forwarded-For", ip)
				req.Header.Set("X-Real-IP", ip)
			}
		} else {
			req.Header.Set("X-Forwarded-For", "127.0.0.1")
			req.Header.Set("X-Real-IP", "127.0.0.1")
		}
		resp, err := transport.RoundTrip(req)
		if err != nil {
			writePlain(w, 502, "Bad gateway.")
			return
		}
		defer resp.Body.Close()
		for name, values := range resp.Header {
			lower := strings.ToLower(name)
			if isHopByHop(lower) {
				continue
			}
			for _, v := range values {
				w.Header().Add(name, v)
			}
		}
		w.Header().Del("Transfer-Encoding")
		w.WriteHeader(resp.StatusCode)
		flusher, _ := w.(http.Flusher)
		buf := make([]byte, 32*1024)
		for {
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				if _, werr := w.Write(buf[:n]); werr != nil {
					return
				}
				if flusher != nil {
					flusher.Flush()
				}
			}
			if readErr == io.EOF {
				return
			}
			if readErr != nil {
				// Do not write a final chunk that makes a broken upstream body look complete.
				panic(http.ErrAbortHandler)
			}
		}
	})
}

func clientIP(r *http.Request) string {
	if remote, ok := r.Context().Value(remoteAddrKey{}).(net.Addr); ok && remote != nil {
		host, _, err := net.SplitHostPort(remote.String())
		if err == nil {
			return host
		}
		return remote.String()
	}
	return ""
}

func isHopByHop(name string) bool {
	switch name {
	case "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
		"te", "trailer", "transfer-encoding", "upgrade":
		return true
	}
	return false
}
