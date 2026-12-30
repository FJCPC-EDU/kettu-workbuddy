package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"regexp"
	"strings"
	"time"

	"kettu-workbuddy/native/protocol"
)

const (
	cliBodyMax   = 4 << 20
	cliTurnLimit = 3 * time.Minute
	cliMaxActive = 3
)

var cliKey = regexp.MustCompile(`^[0-9a-f]{32}$`)
var cliModel = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

type cliLauncher func(context.Context, string) (*cliProcess, error)

type cliTurn struct {
	cancel   context.CancelFunc
	requests chan protocol.Request
}

// This is the entire return surface to QuickJS. No raw CLI frames, stderr,
// control replies, permission details, account data or diagnostic strings.
type cliReply struct {
	Code    string    `json:"code,omitempty"`
	Ready   bool      `json:"ready,omitempty"`
	Text    string    `json:"text,omitempty"`
	Done    bool      `json:"done,omitempty"`
	Finish  string    `json:"finish,omitempty"`
	Usage   *cliUsage `json:"usage,omitempty"`
	Credits *float64  `json:"credits,omitempty"`
}

// One actor per HTTP request. A read pulls at most one bounded fragment and
// applies backpressure. The companion's main reader remains free to cancel it.
func (a *app) handleCLI(r protocol.Request, launch cliLauncher) {
	kind := protocol.CanonicalType(r.Type)
	fail := func(code string) { a.reply(r.ID, true, cliReply{Code: code}, "") }
	if !cliKey.MatchString(r.Key) {
		fail("invalid")
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	t := a.chats[r.Key]
	switch kind {
	case "clicancel":
		if t != nil {
			t.cancel()
		}
		fail("")
	case "clicheck", "cliopen":
		if t != nil || len(a.chats) >= cliMaxActive {
			fail("busy")
			return
		}
		if r.Site != "workbuddy" || !validCLIUID(r.UID) || (kind == "cliopen" && !cliModel.MatchString(r.Model)) || r.Data != "" {
			fail("invalid")
			return
		}
		select {
		case <-a.quit:
			fail("cancelled")
			return
		default:
		}
		if a.chats == nil {
			a.chats = make(map[string]*cliTurn)
		}
		ctx, cancel := context.WithTimeout(context.Background(), cliTurnLimit)
		t = &cliTurn{cancel: cancel, requests: make(chan protocol.Request, 1)}
		a.chats[r.Key] = t
		a.chatWG.Add(1)
		go func() {
			defer a.chatWG.Done()
			defer cancel()
			last, reply := t.run(ctx, a, r, launch)
			a.mu.Lock()
			delete(a.chats, r.Key)
			a.mu.Unlock()
			if ctx.Err() != nil {
				reply = cliReply{Code: "cancelled"}
			}
			if ctx.Err() == context.DeadlineExceeded {
				reply.Code = "timeout"
			}
			if last != "" {
				a.reply(last, true, reply, "")
			}
			select {
			case req := <-t.requests:
				failLate := cliReply{Code: "cancelled"}
				a.reply(req.ID, true, failLate, "")
			default:
			}
		}()
	default:
		if t == nil {
			fail("cancelled")
			return
		}
		select {
		case t.requests <- r:
		default:
			fail("busy")
		}
	}
}

func validCLIUID(uid string) bool {
	return uid != "" && len(uid) <= 256 && strings.TrimSpace(uid) == uid && !strings.ContainsAny(uid, "\x00\r\n")
}

func (t *cliTurn) run(ctx context.Context, a *app, open protocol.Request, launch cliLauncher) (string, cliReply) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return open.ID, cliReply{Code: "unavailable"}
	}
	id[6] = id[6]&15 | 64
	id[8] = id[8]&63 | 128
	session := fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:])
	p, err := launch(ctx, session)
	if err != nil {
		return open.ID, cliReply{Code: "unavailable"}
	}
	defer p.close()
	probe := protocol.CanonicalType(open.Type) == "clicheck"
	if code := p.initialize(open.UID, open.Model, session, probe); code != "" {
		return open.ID, cliReply{Code: code}
	}
	if probe {
		return open.ID, cliReply{Ready: true}
	}
	a.reply(open.ID, true, cliReply{Ready: true}, "")
	var body strings.Builder
	var stream cliStream
	sent := false
	for {
		select {
		case <-ctx.Done():
			return "", cliReply{}
		case req := <-t.requests:
			kind := protocol.CanonicalType(req.Type)
			var reply cliReply
			switch {
			case !sent && (kind == "clipart" || kind == "clisend"):
				if body.Len()+len(req.Data) > cliBodyMax {
					return req.ID, cliReply{Code: "size"}
				}
				body.WriteString(req.Data)
				if kind == "clisend" {
					if ctx.Err() != nil {
						return req.ID, cliReply{Code: "cancelled"}
					}
					if code := p.send(session, body.String()); code != "" {
						return req.ID, cliReply{Code: code}
					}
					body.Reset()
					sent = true
				}
				reply.Ready = true
			case sent && kind == "cliread":
				reply = stream.read(p, session, open.Model)
			default:
				reply.Code = "invalid"
			}
			if reply.Done || reply.Code != "" {
				return req.ID, reply
			}
			a.reply(req.ID, true, reply, "")
		}
	}
}
