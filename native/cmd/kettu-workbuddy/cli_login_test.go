package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kettu-workbuddy/native/protocol"
)

const codeBuddyAccount = `{"userId":"synthetic-user","uid":"synthetic-user","type":"personal","environment":"internal","token":"private-fixture"}`
const codeBuddyBrowser = `{"type":"control_request","request":{"subtype":"auth_url_callback","authState":{"authUrl":"https://www.codebuddy.cn/login?state=fixture","state":"fixture"}}}` + "\n"
const codeBuddyResult = `{"type":"control_request","request":{"subtype":"auth_result_callback","success":true,"userinfo":` + codeBuddyAccount + `}}` + "\n"

func codeBuddyInit(account string) string {
	return `{"type":"control_response","response":{"request_id":"init","subtype":"success","response":{"account":` + account + `,"models":[{"id":"first"},{"id":"second"},{"id":"off"},{"id":"invalid model"}]}}}` + "\n"
}

func TestCodeBuddyBrowserOnly(t *testing.T) {
	for _, tc := range []struct{ name, frames, code string }{
		{"approved", codeBuddyBrowser + codeBuddyResult, ""},
		{"no browser", codeBuddyResult, "login"},
		{"duplicate browser", codeBuddyBrowser + codeBuddyBrowser + codeBuddyResult, "login"},
		{"foreign site", strings.Replace(codeBuddyBrowser, "www.codebuddy.cn", "www.codebuddy.cn.example.invalid", 1) + codeBuddyResult, "login"},
		{"embedded user", strings.Replace(codeBuddyBrowser, "www.codebuddy.cn", "user"+"@"+"www.codebuddy.cn", 1) + codeBuddyResult, "login"},
		{"insecure", strings.Replace(codeBuddyBrowser, "https:", "http:", 1) + codeBuddyResult, "login"},
		{"port", strings.Replace(codeBuddyBrowser, ".cn/", ".cn:8000/", 1) + codeBuddyResult, "login"},
		{"state mismatch", strings.Replace(codeBuddyBrowser, "state=fixture", "state=other", 1) + codeBuddyResult, "login"},
		{"control", codeBuddyBrowser + `{"type":"control_request","request":{"subtype":"can_use_tool"}}`, "tools"},
		{"unconfirmed", codeBuddyBrowser + `{"type":"control_response","response":{"request_id":"login","subtype":"success","response":{"success":true,"userinfo":` + codeBuddyAccount + `}}}`, "login"},
		{"no sign-in", codeBuddyBrowser + strings.Replace(codeBuddyResult, "private-fixture", "", 1), "login"},
		{"wrong environment", codeBuddyBrowser + strings.Replace(codeBuddyResult, "internal", "external", 1), "mismatch"},
		{"enterprise", codeBuddyBrowser + strings.Replace(codeBuddyResult, "personal", "enterprise", 1), "mismatch"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var sent bytes.Buffer
			p := cliPipe(&sent, strings.NewReader(codeBuddyInit("null")+tc.frames), func() {})
			uid, code := p.signIn("")
			if code != tc.code || (code == "" && uid != "synthetic-user") || (code != "" && uid != "") {
				t.Fatalf("unexpected login result code %q", code)
			}
			if strings.Contains(sent.String(), "fixture") || strings.Contains(sent.String(), `"type":"user"`) || strings.Contains(sent.String(), "logout") || !strings.Contains(sent.String(), `"methodId":"external"`) {
				t.Fatal("unexpected browser control")
			}
		})
	}
}

func TestCodeBuddyDiscoverAndVerifyInNewProcess(t *testing.T) {
	for _, tc := range []struct{ name, restored, code string }{
		{"same account", codeBuddyAccount, ""},
		{"empty", "null", "login"},
		{"changed UID", strings.ReplaceAll(codeBuddyAccount, "synthetic-user", "different"), "mismatch"},
		{"contradictory UID", strings.Replace(codeBuddyAccount, "synthetic-user", "different", 1), "mismatch"},
		{"wrong environment", strings.Replace(codeBuddyAccount, "internal", "external", 1), "mismatch"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id, err := newCLISession()
			if err != nil {
				t.Fatal("session")
			}
			profile := strings.ReplaceAll(id, "-", "")
			dir, err := cliProfileDir(profile)
			if err != nil {
				t.Fatal("fixture directory")
			}
			var sessions []string
			var sent bytes.Buffer
			closed := 0
			launch := func(_ context.Context, sid, selected string) (*cliProcess, error) {
				if selected != profile || closed != len(sessions) {
					t.Fatal("unexpected session overlap or profile")
				}
				sessions = append(sessions, sid)
				frames := codeBuddyInit(tc.restored)
				if len(sessions) == 1 {
					t.Cleanup(func() {
						if !forgetCLIProfile(profile) {
							t.Error("fixture cleanup")
						}
					})
					// Synthetic marker in the random directory created by this test only.
					if err := os.WriteFile(filepath.Join(dir, "account.info"), []byte("marker"), 0600); err != nil {
						t.Fatal("fixture marker")
					}
					frames = codeBuddyInit("null") + codeBuddyBrowser + codeBuddyResult
				}
				return cliPipe(&sent, strings.NewReader(frames), func() { closed++ }), nil
			}
			turn := &cliTurn{profile: profile}
			req := protocol.Request{Type: "cliLogin", ID: "approval", Site: "workbuddy", Key: profile, Profile: profile}
			_, reply := turn.run(context.Background(), &app{}, req, launch)
			if reply.Code != tc.code || reply.Ready != (tc.code == "") || reply.Scoped != reply.Ready {
				t.Fatalf("unexpected proof %q", reply.Code)
			}
			if reply.Ready && reply.UID != "synthetic-user" || !reply.Ready && reply.UID != "" {
				t.Fatal("incorrect discovery")
			}
			if closed != 2 || sessions[0] == sessions[1] || strings.Count(sent.String(), `"subtype":"authenticate"`) != 1 || strings.Contains(sent.String(), `"type":"user"`) {
				t.Fatal("not a clean second process")
			}
			checkCodeBuddyReply(t, reply)
		})
	}
}

func checkCodeBuddyReply(t *testing.T, reply cliReply) {
	t.Helper()
	serialized, err := json.Marshal(reply)
	if err != nil {
		t.Fatal("reply encoding")
	}
	for _, unsafe := range []string{"private-fixture", "authUrl", "userinfo", "token", "apiKey", "authState", "https://"} {
		if bytes.Contains(serialized, []byte(unsafe)) {
			t.Fatal("raw data in native result")
		}
	}
}

func TestCodeBuddyVerifiedCatalog(t *testing.T) {
	const catalog = `{"type":"control_response","response":{"request_id":"catalog","subtype":"success","response":{"availableModels":[{"modelId":"first"},{"modelId":"second"},{"modelId":"off"},{"modelId":"invalid model"}],"rawModels":[{"id":"first","name":"First","credits":"x0.5","maxInputTokens":64000,"maxOutputTokens":4096,"supportsToolCall":true,"supportsImages":true,"supportsReasoning":true,"apiKey":"private-fixture","url":"https://example.invalid"},{"id":"second","name":"https://example.invalid","supportsImages":true,"disabledMultimodal":true,"supportsToolCall":false,"credits":"private-fixture"},{"id":"off","disabled":true},{"id":"unlisted"},{"id":"invalid model"}]}}}`
	for _, tc := range []struct{ uid, account, code string }{
		{"synthetic-user", codeBuddyAccount, ""}, {"different", codeBuddyAccount, "mismatch"}, {"synthetic-user", "null", "login"},
	} {
		var input bytes.Buffer
		p := cliPipe(&input, strings.NewReader(codeBuddyInit(tc.account)+catalog), func() {})
		turn := &cliTurn{uid: tc.uid}
		reply := turn.probeLogin(&app{}, p, "clicatalog", tc.uid, false)
		checkCodeBuddyReply(t, reply)
		if reply.Code != tc.code || reply.UID != "" || reply.Ready != (tc.code == "") || strings.Contains(input.String(), "authenticate") || strings.Contains(input.String(), `"type":"user"`) || strings.Contains(input.String(), "private-fixture") {
			t.Fatal("catalogue requested without account verification")
		}
		if strings.Contains(input.String(), `"subtype":"get_available_models"`) != reply.Ready {
			t.Fatal("unexpected metadata request")
		}
		if !reply.Ready {
			continue
		}
		if reply.Models == nil || len(*reply.Models) != 2 {
			t.Fatal("unavailable models in catalogue")
		}
		rows := *reply.Models
		if rows[0].ID != "first" || !*rows[0].SupportsImages || !*rows[0].SupportsToolCall || !*rows[0].SupportsReasoning || rows[0].MaxInputTokens != 64000 || rows[0].MaxOutputTokens != 4096 || rows[0].Credits != "x0.5" {
			t.Fatal("capabilities not preserved")
		}
		if rows[1].ID != "second" || *rows[1].SupportsImages || *rows[1].SupportsToolCall || rows[1].Name != "" || rows[1].Credits != "" {
			t.Fatal("unsupported or unsafe metadata")
		}
	}
}

func TestCodeBuddyDefaultAndBusyUID(t *testing.T) {
	turn := &cliTurn{}
	a := &app{}
	probe := func() cliReply {
		return turn.probeLogin(a, cliPipe(io.Discard, strings.NewReader(codeBuddyInit(codeBuddyAccount)), func() {}), "clicheck", "", true)
	}
	a.chats = map[string]*cliTurn{"peer": {uid: "synthetic-user", profile: strings.Repeat("a", 32)}}
	if reply := probe(); reply.Code != "busy" || reply.UID != "" {
		t.Fatal("discovery conflicted with active client")
	}
	delete(a.chats, "peer")
	reply := probe()
	if !reply.Ready || reply.UID != "synthetic-user" || reply.Scoped {
		t.Fatal("missing global discovery")
	}
	checkCodeBuddyReply(t, reply)
}

func TestCodeBuddyCancelWaitsForLoginExit(t *testing.T) {
	var out bytes.Buffer
	a := &app{out: &syncWriter{w: bufio.NewWriter(&out)}, quit: make(chan struct{})}
	started, stopped := make(chan struct{}), make(chan struct{})
	launch := func(ctx context.Context, _, _ string) (*cliProcess, error) {
		r, w := io.Pipe()
		go func() {
			close(started)
			<-ctx.Done()
			<-stopped
			w.Close()
		}()
		return cliPipe(io.Discard, r, func() { r.Close() }), nil
	}
	key := strings.Repeat("b", 32)
	a.handleCLI(protocol.Request{Type: "cliCheck", ID: "check", Site: "workbuddy", Key: key}, launch)
	<-started
	a.handleCLI(protocol.Request{Type: "cliCancel", ID: "cancel", Key: key}, launch)
	if out.Len() != 0 {
		t.Error("cancellation acknowledged before the pending login exited")
	}
	close(stopped)
	a.chatWG.Wait()
	if len(a.chats) != 0 {
		t.Fatal("cancelled login still active")
	}
	d := json.NewDecoder(&out)
	var ack, cancelled protocol.Reply
	if d.Decode(&ack) != nil || ack.ID != "cancel" || !ack.OK || d.Decode(&cancelled) != nil || cancelled.ID != "check" || cancelled.Result.(map[string]any)["code"] != "cancelled" {
		t.Fatal("missing cancellation replies")
	}
}

func TestCodeBuddyLoginRequestsStayScoped(t *testing.T) {
	key := strings.Repeat("a", 32)
	for _, req := range []protocol.Request{
		{Type: "cliLogin", Site: "workbuddy-ai", Profile: key},
		{Type: "cliLogin", Site: "workbuddy"},
		{Type: "cliLogin", Site: "workbuddy", Profile: key, Path: "arbitrary"},
		{Type: "cliLogin", Site: "workbuddy", Profile: key, Token: "private-fixture"},
		{Type: "cliLogin", Site: "workbuddy", Profile: key, Data: "not a prompt"},
		{Type: "cliCheck", Site: "workbuddy", Profile: key},
		{Type: "cliCatalog", Site: "workbuddy"},
		{Type: "cliCatalog", Site: "workbuddy", UID: "malformed\u2003id"},
		{Type: "cliOpen", Site: "workbuddy", Model: "first"},
	} {
		var out bytes.Buffer
		a := &app{out: &syncWriter{w: bufio.NewWriter(&out)}, quit: make(chan struct{})}
		req.ID, req.Key = "invalid", key
		a.handleCLI(req, func(context.Context, string, string) (*cliProcess, error) {
			t.Error("invalid request started a client")
			return nil, io.ErrUnexpectedEOF
		})
		a.chatWG.Wait()
		if !strings.Contains(out.String(), `"code":"invalid"`) || strings.Contains(out.String(), "private-fixture") {
			t.Fatalf("unsafe request accepted for %s", req.Type)
		}
	}
}
