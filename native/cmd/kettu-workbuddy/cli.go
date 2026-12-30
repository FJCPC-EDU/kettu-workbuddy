package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode"

	"kettu-workbuddy/native/protocol"
)

const (
	cliBodyMax   = 4 << 20
	cliTurnLimit = 3 * time.Minute
	cliMaxActive = 3
)

var cliKey = regexp.MustCompile(`^[0-9a-f]{32}$`)
var cliModel = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`)

type cliLauncher func(context.Context, string, string) (*cliProcess, error)

type cliTurn struct {
	uid      string
	profile  string
	created  bool
	forgetID string
	login    bool
	cancelID string
	cancel   context.CancelFunc
	requests chan protocol.Request
}

// Discovery returns only the verified UID to the plugin. Never send credentials,
// raw control replies, stderr or diagnostic strings to QuickJS.
type cliReply struct {
	Code    string             `json:"code,omitempty"`
	Ready   bool               `json:"ready,omitempty"`
	Scoped  bool               `json:"scoped,omitempty"`
	Content bool               `json:"content,omitempty"`
	Call    *cliCallChunk      `json:"call,omitempty"`
	Text    string             `json:"text,omitempty"`
	Done    bool               `json:"done,omitempty"`
	Finish  string             `json:"finish,omitempty"`
	Usage   *cliUsage          `json:"usage,omitempty"`
	Credits *float64           `json:"credits,omitempty"`
	UID     string             `json:"uid,omitempty"`
	Models  *[]cliCatalogModel `json:"models,omitempty"`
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
			// A cancelled browser action can be retried immediately after the
			// acknowledgement. Release its process and login slot first.
			if t.login && t.cancelID == "" && r.ID != "" {
				t.cancelID = r.ID
				return
			}
		}
		fail("")
	case "cliforget":
		if r.Profile != r.Key || r.Site != "workbuddy" || !validCLIUID(r.UID) || r.ID == "" {
			fail("invalid")
			return
		}
		for _, active := range a.chats {
			if active.profile != r.Profile {
				continue
			}
			if active.uid != r.UID || active.forgetID != "" {
				fail("busy")
				return
			}
			// Wait for the process to exit so it cannot recreate the login.
			active.forgetID = r.ID
			active.cancel()
			return
		}
		a.forgetCLI(r.ID, r.Profile)
	case "clilogin", "clicheck", "clicatalog", "cliopen":
		if t != nil || len(a.chats) >= cliMaxActive {
			fail("busy")
			return
		}
		discover := (kind == "clilogin" || kind == "clicheck") && r.UID == ""
		if r.Site != "workbuddy" || (!discover && !validCLIUID(r.UID)) || (kind == "cliopen" && !cliModel.MatchString(r.Model)) || (kind != "cliopen" && r.Data != "") ||
			r.Token != "" || r.Path != "" || r.Upstream != "" ||
			(r.Profile != "" && !cliKey.MatchString(r.Profile)) || (kind == "clilogin" && r.Profile != r.Key) || (kind == "clicheck" && r.Profile != "") {
			fail("invalid")
			return
		}
		// One client per UID and per login (including the default). Two
		// processes must never rotate the same login concurrently.
		for _, active := range a.chats {
			if active.uid == r.UID || active.profile == r.Profile {
				fail("busy")
				return
			}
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
		t = &cliTurn{uid: r.UID, profile: r.Profile, cancel: cancel, requests: make(chan protocol.Request, 1)}
		t.login = kind == "clilogin" || kind == "clicheck"
		a.chats[r.Key] = t
		a.chatWG.Add(1)
		go func() {
			defer a.chatWG.Done()
			defer cancel()
			last, reply := t.run(ctx, a, r, launch)
			a.mu.Lock()
			delete(a.chats, r.Key)
			if ctx.Err() != nil {
				reply = cliReply{Code: "cancelled"}
			}
			if ctx.Err() == context.DeadlineExceeded {
				reply.Code = "timeout"
			}
			if t.forgetID != "" {
				a.forgetCLI(t.forgetID, t.profile)
			} else if t.created && !reply.Ready && !forgetCLIProfile(t.profile) {
				reply = cliReply{Code: "cleanup"}
			}
			a.mu.Unlock()
			if t.cancelID != "" {
				a.reply(t.cancelID, true, cliReply{}, "")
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

func (a *app) forgetCLI(id, profile string) {
	reply := cliReply{Ready: true, Scoped: true}
	if !forgetCLIProfile(profile) {
		reply = cliReply{Code: "cleanup"}
	}
	a.reply(id, true, reply, "")
}

func validCLIUID(uid string) bool {
	return uid != "" && len(uid) <= 256 && strings.IndexFunc(uid, func(c rune) bool {
		return unicode.IsSpace(c) || unicode.IsControl(c) || c == '\ufeff'
	}) < 0
}

func newCLISession() (string, error) {
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return "", err
	}
	id[6] = id[6]&15 | 64
	id[8] = id[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", id[:4], id[4:6], id[6:8], id[8:10], id[10:]), nil
}

func (t *cliTurn) run(ctx context.Context, a *app, open protocol.Request, launch cliLauncher) (string, cliReply) {
	kind := protocol.CanonicalType(open.Type)
	expected := open.UID
	if kind == "clilogin" {
		dir, err := cliProfileDir(open.Profile)
		if err != nil || os.Mkdir(dir, 0700) != nil {
			return open.ID, cliReply{Code: "store"}
		}
		t.created = true
		sid, err := newCLISession()
		if err != nil {
			return open.ID, cliReply{Code: "unavailable"}
		}
		login, err := launch(ctx, sid, open.Profile)
		if err != nil {
			return open.ID, cliReply{Code: "unavailable"}
		}
		uid, code := login.signIn(expected)
		login.close()
		if code != "" || ctx.Err() != nil {
			return open.ID, cliReply{Code: code}
		}
		// Only a second, clean process can confirm a restorable login.
		expected = uid
	}
	// A missing private login cannot be satisfied by the default account,
	// even when the user has since signed that same UID in globally.
	if open.Profile != "" && !cliProfileReady(open.Profile) {
		return open.ID, cliReply{Code: "login"}
	}
	session, err := newCLISession()
	if err != nil {
		return open.ID, cliReply{Code: "unavailable"}
	}
	var options cliOptions
	if kind == "cliopen" {
		var ok bool
		options, ok = cliOpenOptions(open.Data)
		if !ok {
			return open.ID, cliReply{Code: "options"}
		}
		ctx = context.WithValue(ctx, cliOptionsKey{}, options)
	}
	p, err := launch(ctx, session, open.Profile)
	if err != nil {
		return open.ID, cliReply{Code: "unavailable"}
	}
	defer p.close()
	p.options = options
	if kind != "cliopen" {
		return open.ID, t.probeLogin(a, p, kind, expected, open.UID == "")
	}
	if code := p.initialize(open.UID, open.Model, session, false); code != "" {
		return open.ID, cliReply{Code: code}
	}
	ready := cliReply{Ready: true, Scoped: open.Profile != ""}
	ready.Content = open.Data != ""
	a.reply(open.ID, true, ready, "")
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
