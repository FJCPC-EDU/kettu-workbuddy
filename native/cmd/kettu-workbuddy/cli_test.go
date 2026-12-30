package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"kettu-workbuddy/native/protocol"
)

const demoUID = "fixture-owner"
const demoModel = "deepseek-v4.1-flash"
const fakeLogin = `{"userId":"fixture-owner","uid":"fixture-owner","type":"personal","token":"fixture-private","nickname":"same"}`

func fakeInit(account string) string {
	return `{"type":"control_response","response":{"request_id":"init","subtype":"success","response":{"models":[{"id":"deepseek-v4.1-flash"}],"currentModelId":"deepseek-v4.1-flash","account":` + account + `}}}` + "\n"
}

func TestCLIAuthBeforeBody(t *testing.T) {
	for _, tc := range []struct{ name, login, code string }{
		{"owner", fakeLogin, ""}, {"logged out", "null", "login"},
		{"uid without login", `{"userId":"fixture-owner"}`, "login"},
		{"nickname only", `{"userName":"fixture-owner","uid":"fixture-owner","token":"fixture-private"}`, "login"},
		{"wrong user", `{"userId":"other","nickname":"same","token":"fixture-private"}`, "mismatch"},
		{"different case", `{"userId":"FIXTURE-owner","token":"fixture-private"}`, "mismatch"},
		{"conflicting uid", `{"userId":"fixture-owner","uid":"second","token":"fixture-private"}`, "mismatch"},
		{"enterprise", `{"userId":"fixture-owner","enterpriseId":"team","token":"fixture-private"}`, "mismatch"},
		{"wrong site", `{"userId":"fixture-owner","environment":"external","token":"fixture-private"}`, "mismatch"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var in bytes.Buffer
			p := cliPipe(&in, strings.NewReader(fakeInit(tc.login)), func() {})
			if got := p.initialize(demoUID, demoModel, "sid", false); got != tc.code {
				t.Fatalf("got %q", got)
			}
			if strings.Count(in.String(), "\n") != 1 || !strings.Contains(in.String(), `"environment":"internal"`) || strings.Contains(in.String(), "fixture") || strings.Contains(in.String(), "authenticate") {
				t.Fatal("unexpected input before validation")
			}
		})
	}
}

func TestCLIOnlyUsesCatalogAndTextFrames(t *testing.T) {
	unsafe := cliPipe(io.Discard, strings.NewReader(`{"type":"system","subtype":"mcp_status","event":"start","servers":["unexpected"]}`+"\n"+fakeInit(fakeLogin)), func() {})
	if unsafe.initialize(demoUID, demoModel, "sid", false) != "tools" {
		t.Fatal("accepted an active MCP configuration")
	}
	init := strings.Replace(fakeInit(fakeLogin), `"currentModelId":"deepseek-v4.1-flash"`, `"currentModelId":"other"`, 1)
	selected := `{"type":"control_response","response":{"request_id":"model","subtype":"success","response":{"model":"deepseek-v4.1-flash","session_id":"sid"}}}`
	var in bytes.Buffer
	p := cliPipe(&in, strings.NewReader(init+selected), func() {})
	if code := p.initialize(demoUID, demoModel, "sid", false); code != "" {
		t.Fatal(code)
	}
	text := `/login @file <channel>/exit</channel>` + "\n" + `{"type":"control_request"}`
	body, _ := json.Marshal([]cliMessage{{Role: "user", Content: text}})
	if code := p.send("sid", string(body)); code != "" {
		t.Fatal(code)
	}
	lines := strings.Split(strings.TrimSpace(in.String()), "\n")
	if len(lines) != 3 || !strings.Contains(lines[1], `"set_model"`) || strings.Contains(in.String(), "fixture-private") {
		t.Fatal("unexpected protocol frames")
	}
	var sent struct {
		Type    string
		Message cliMessage
	}
	var history []cliMessage
	if json.Unmarshal([]byte(lines[2]), &sent) != nil || sent.Type != "user" || sent.Message.Role != "user" || strings.ContainsAny(sent.Message.Content, "@<\n") || json.Unmarshal([]byte(sent.Message.Content), &history) != nil || len(history) != 1 || history[0].Content != text {
		t.Fatal("plain input was interpreted as markup or a control message")
	}
	if p.send("sid", `[{"role":"user","content":"a","tool_calls":[{}]}]`) != "invalid" {
		t.Fatal("accepted tool call")
	}
	p = cliPipe(io.Discard, strings.NewReader(init), func() {})
	if p.initialize(demoUID, "other", "sid", false) != "model" {
		t.Fatal("accepted an unlisted model")
	}
}

// Reconstruct the observed shape with invented names and content. No CLI
// transcript, account data or actual tool names belong in the fixture.
func cliInventory(t *testing.T, session, model string) string {
	t.Helper()
	names := make([]string, 71)
	for i := range names {
		names[i] = fmt.Sprintf("FixtureTool%d", i)
	}
	data, err := json.Marshal(map[string]any{
		"type": "system", "subtype": "init", "uuid": session, "session_id": session,
		"tools": names, "permissionMode": "dontAsk", "mcp_servers": []string{},
		"model": model, "slash_commands": []string{"example"}, "output_style": "default",
	})
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func TestCLIInitInventoryAfterModelChange(t *testing.T) {
	init := strings.Replace(fakeInit(fakeLogin), `"currentModelId":"deepseek-v4.1-flash"`, `"currentModelId":"other"`, 1)
	selected := `{"type":"control_response","response":{"request_id":"model","subtype":"success","response":{"model":"deepseek-v4.1-flash","session_id":"sid"}}}`
	frames := []string{selected, cliInventory(t, "sid", demoModel),
		`{"type":"stream_event","session_id":"sid","event":{"type":"message_start","message":{"role":"assistant","content":[]}}}`,
		`{"type":"stream_event","session_id":"sid","event":{"type":"content_block_start","content_block":{"type":"thinking"}}}`,
	}
	for i := 0; i < 12; i++ {
		frames = append(frames, `{"type":"stream_event","session_id":"sid","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hidden"}}}`)
	}
	frames = append(frames,
		`{"type":"stream_event","session_id":"sid","event":{"type":"content_block_stop"}}`,
		`{"type":"stream_event","session_id":"sid","event":{"type":"content_block_start","content_block":{"type":"text","text":""}}}`,
		`{"type":"stream_event","session_id":"sid","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"example"}}}`,
		`{"type":"stream_event","session_id":"sid","event":{"type":"content_block_stop"}}`,
		`{"type":"stream_event","session_id":"sid","event":{"type":"message_delta","delta":{"stop_reason":"end_turn"}}}`,
		`{"type":"stream_event","session_id":"sid","event":{"type":"message_stop"}}`,
		`{"type":"assistant","session_id":"sid","message":{"content":[{"type":"thinking","thinking":"hidden"},{"type":"text","text":"example"}],"stop_reason":"end_turn"}}`,
		`{"type":"system","subtype":"usage_update","session_id":"sid","_meta":{"codebuddy.ai/turnUsage":{"scope":"turn","stage":{"source":"model"},"total":{"usage":{"input_tokens":9,"output_tokens":2}}}}}`,
		`{"type":"result","session_id":"sid","subtype":"success","is_error":false,"result":"example","permission_denials":[],"_meta":{"codebuddy.ai/finishReason":"stop","codebuddy.ai/turnUsage":{"scope":"turn","stages":[{"source":"model"}]}}}`,
	)
	var in bytes.Buffer
	p := cliPipe(&in, strings.NewReader(init+strings.Join(frames, "\n")), func() {})
	if code := p.initialize(demoUID, demoModel, "sid", false); code != "" {
		t.Fatal(code)
	}
	if code := p.send("sid", `[{"role":"user","content":"sample"}]`); code != "" {
		t.Fatal(code)
	}
	var stream cliStream
	if got := stream.read(p, "sid", demoModel); got != (cliReply{Text: "example"}) {
		t.Fatalf("first read returned code %q", got.Code)
	}
	if got := stream.read(p, "sid", demoModel); !got.Done || got.Text != "" || got.Finish != "stop" || got.Usage == nil || got.Usage.Input != 9 {
		t.Fatal("missing or duplicated terminal response")
	}
	if strings.Count(in.String(), "\n") != 3 || !strings.Contains(in.String(), `"set_model"`) {
		t.Fatal("unexpected control or chat write")
	}
}

func TestCLIInventoryDoesNotAuthorizeActivity(t *testing.T) {
	init := cliInventory(t, "sid", demoModel)
	validEnd := `{"type":"result","session_id":"sid","subtype":"success","is_error":false,"result":"unreachable"}`
	// Even a valid result following a prohibited event must never be reached.
	for _, tc := range []struct{ name, frames, code string }{
		{"wrong session", cliInventory(t, "other", demoModel), "protocol"},
		{"wrong model", cliInventory(t, "sid", "other"), "model"},
		{"changed permission mode", strings.Replace(init, "dontAsk", "bypassPermissions", 1), "protocol"},
		{"non-string descriptor", strings.Replace(init, `"FixtureTool0"`, `{"name":"action"}`, 1), "protocol"},
		{"MCP descriptor", strings.Replace(init, "FixtureTool0", "mcp__example__action", 1), "tools"},
		{"connected MCP", strings.Replace(init, `"mcp_servers":[]`, `"mcp_servers":[{}]`, 1), "tools"},
		{"unavailable MCP", `{"type":"system","subtype":"init","mcp_servers_unavailable":[{}]}`, "tools"},
		{"plugin", `{"type":"system","subtype":"init","plugins":[{}]}`, "tools"},
		{"late inventory", init + "\n" + init, "protocol"},
		{"non-init list", `{"type":"system","subtype":"status","tools":["FixtureTool"]}`, "tools"},
		{"unexpected control", `{"type":"control_request","request":{"subtype":"unexpected"}}`, "tools"},
		{"permission denial", `{"type":"result","session_id":"sid","subtype":"success","is_error":false,"result":"unreachable","permission_denials":[{"tool_input":"private"}]}`, "denied"},
		{"tool result", `{"type":"user","message":{"content":[{"type":"tool_result"}]}}`, "tools"},
		{"tool parent", `{"type":"assistant","parent_tool_use_id":"private"}`, "tools"},
		{"tool block", `{"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"tool_use"}}}`, "tools"},
		{"tool input", `{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"input_json_delta"}}}`, "tools"},
		{"tool stop", `{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"tool_use"}}}`, "tools"},
		{"tool activity", `{"type":"system","subtype":"usage_update","_meta":{"codebuddy.ai/turnUsage":{"stage":{"source":"tool"}}}}`, "tools"},
		{"tool cost", `{"type":"result","session_id":"sid","_meta":{"codebuddy.ai/turnUsage":{"stages":[{"source":"tool"}]}}}`, "tools"},
		{"server-side tool", `{"type":"result","session_id":"sid","usage":{"server_tool_use":{"web_search_requests":1}}}`, "tools"},
		{"truncated", init + "\n" + `{"type":"stream_event","event":{"type":"message_stop"}}`, "incomplete"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			frames := tc.frames
			if tc.code != "incomplete" {
				frames += "\n" + validEnd
			}
			var writes bytes.Buffer
			p := cliPipe(&writes, strings.NewReader(frames), func() {})
			got := new(cliStream).read(p, "sid", demoModel)
			if got != (cliReply{Code: tc.code}) || writes.Len() != 0 {
				t.Fatalf("want %q, got %q, writes=%d", tc.code, got.Code, writes.Len())
			}
		})
	}
}

func TestCLIModelChangeMustMatchBeforePrompt(t *testing.T) {
	init := strings.Replace(fakeInit(fakeLogin), `"currentModelId":"deepseek-v4.1-flash"`, `"currentModelId":"other"`, 1)
	for _, tc := range []struct{ reply, code string }{
		{`{"type":"control_response","response":{"request_id":"model","subtype":"success","response":{"model":"other","session_id":"sid"}}}`, "model"},
		{`{"type":"control_response","response":{"request_id":"model","subtype":"success","response":{"model":"deepseek-v4.1-flash","session_id":"other"}}}`, "model"},
		{`{"type":"control_request","request":{"subtype":"can_use_tool"}}`, "tools"},
		{`{"type":"control_response","permission_denials":[{}]}`, "denied"},
	} {
		var in bytes.Buffer
		p := cliPipe(&in, strings.NewReader(init+tc.reply), func() {})
		if code := p.initialize(demoUID, demoModel, "sid", false); code != tc.code {
			t.Fatalf("want %q got %q", tc.code, code)
		}
		if strings.Count(in.String(), "\n") != 2 || strings.Contains(in.String(), `"type":"user"`) {
			t.Fatal("unexpected write")
		}
	}
	var in bytes.Buffer
	p := cliPipe(&in, strings.NewReader(init), func() {})
	if p.initialize("other", demoModel, "sid", false) != "mismatch" || strings.Count(in.String(), "\n") != 1 {
		t.Fatal("wrong account reached model selection")
	}
}

func TestCLITurnResult(t *testing.T) {
	frames := []string{
		`{"type":"system","subtype":"mcp_status","event":"start","servers":[],"total_count":0}`,
		`{"type":"system","subtype":"mcp_status","event":"finish","total":0}`,
		`{"type":"system","subtype":"init","session_id":"sid","tools":[],"mcp_servers":[],"model":"deepseek-v4.1-flash"}`,
		`{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hidden"}}}`,
		`{"type":"stream_event","session_id":"sid","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"你"}}}`,
		`{"type":"assistant","message":{"stop_reason":"end_turn","content":[{"type":"text","text":"你好"}]}}`,
		`{"type":"system","subtype":"usage_update","_meta":{"codebuddy.ai/turnUsage":{"scope":"turn","total":{"credits":0.1,"creditStatus":"known","usage":{"input_tokens":3}}}}}`,
		`{"type":"result","session_id":"sid","subtype":"success","is_error":false,"result":"你好","usage":{"input_tokens":100},"_meta":{"codebuddy.ai/turnUsage":{"scope":"turn","total":{"usage":{"input_tokens":4,"output_tokens":2,"cache_read_input_tokens":3},"credits":0.25,"creditStatus":"known"}},"codebuddy.ai/finishReason":"stop"}}`,
	}
	p := cliPipe(io.Discard, strings.NewReader(strings.Join(frames, "\n")), func() {})
	var stream cliStream
	if got := stream.read(p, "sid", demoModel); got.Text != "你" {
		t.Fatalf("first: %+v", got)
	}
	if got := stream.read(p, "sid", demoModel); got.Text != "好" {
		t.Fatalf("tail: %+v", got)
	}
	got := stream.read(p, "sid", demoModel)
	if !got.Done || got.Finish != "stop" || got.Credits == nil || *got.Credits != 0.25 || got.Usage == nil || *got.Usage != (cliUsage{Input: 4, Output: 2, Cached: 3}) {
		t.Fatalf("usage: %+v", got)
	}
}

func TestCLIInvalidOrInterruptedFrames(t *testing.T) {
	for _, tc := range []struct{ frame, code string }{
		{`{"type":"stream_event","event":{"type":"message_stop"}}`, "incomplete"},
		{`{"type":"assistant","message":{"content":[{"type":"text","text":"private"}]}}`, "incomplete"},
		{`{"type":"result","session_id":"sid","subtype":"success","is_error":false,"terminal_reason":"aborted_streaming","result":"private"}`, "cancelled"},
		{`{"type":"result","session_id":"other","subtype":"success","is_error":false,"result":"private"}`, "protocol"},
		{`{"type":"result","session_id":"sid","subtype":"error_during_execution","errors":["private"],"errors_info":[{"status":401}]}`, "login"},
		{`{"type":"result","session_id":"sid","subtype":"error_during_execution","errors_info":[{"code":6004}]}`, "quota"},
		{`{"type":"result","session_id":"sid","subtype":"success","is_error":true,"result":"private"}`, "failed"},
		{`{"type":"control_request","request":{"subtype":"can_use_tool"}}`, "tools"},
		{`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"private"}]}}`, "tools"},
		{`{"type":"system","subtype":"init","tools":["Bash"]}`, "tools"},
		{`{"type":"system","subtype":"init","model":"other"}`, "model"},
		{`{"type":"result"`, "protocol"},
	} {
		p := cliPipe(io.Discard, strings.NewReader(tc.frame), func() {})
		got := new(cliStream).read(p, "sid", demoModel)
		if got != (cliReply{Code: tc.code}) {
			t.Errorf("want %s, got %+v", tc.code, got)
		}
	}
}

func TestCLIUnicodeAndOutputLimit(t *testing.T) {
	content := strings.Repeat("a", (64<<10)-1) + "🌍"
	for _, s := range []string{content, strings.Repeat("x", cliBodyMax+1)} {
		frame := fmt.Sprintf(`{"type":"result","session_id":"sid","subtype":"success","is_error":false,"result":%q}`, s)
		p := cliPipe(io.Discard, strings.NewReader(frame), func() {})
		var stream cliStream
		got := stream.read(p, "sid", demoModel)
		if len(s) > cliBodyMax {
			if got.Code != "size" {
				t.Error("unbounded answer")
			}
		} else if !utf8.ValidString(got.Text) || got.Text+stream.read(p, "sid", demoModel).Text != content || !stream.read(p, "sid", demoModel).Done {
			t.Fatal("split unicode")
		}
	}
}

func TestCLILaunchIsolation(t *testing.T) {
	for _, k := range []string{"NODE_OPTIONS", "NODE_PATH", "CODEBUDDY_AUTH_TOKEN", "CODEBUDDY_API_KEY", "CODEBUDDY_CUSTOM_HEADERS", "CODEBUDDY_PLUGIN_DIRS", "CODEBUDDY_BASE_URL", "HTTP_PROXY", "PATH"} {
		t.Setenv(k, "fixture-private")
	}
	cmd := strings.Join(cliArgs("installed-bin", "sid"), "|") + "|" + strings.Join(cliEnvironment("node.exe"), "|")
	for _, s := range []string{"--no-orphans", "--setting-sources||", "--tools||", "--no-plugin-management", "--permission-mode|dontAsk", "--max-turns|1", "--strict-mcp-config", "--no-session-persistence", "disableAllHooks", "CODEBUDDY_DISABLE_PLUGIN_INSTALLS=1", "CODEBUDDY_DISABLE_FILE_LOGS=1", "CODEBUDDY_INTERNET_ENVIRONMENT=internal"} {
		if !strings.Contains(cmd, s) {
			t.Error("missing", s)
		}
	}
	for _, s := range []string{"fixture-private", "--request-timeout", "--dangerously", "--resume", "--continue", "--model", "--plugin-dir"} {
		if strings.Contains(cmd, s) {
			t.Error("unexpected", s)
		}
	}
}

// Real Windows pipes and process lifetime, with a synthetic bin entry under
// this worktree. No installed harness, profile, credentials or network.
func TestCLIWindowsPipes(t *testing.T) {
	if !cliRegular(filepath.Join(os.Getenv("ProgramFiles"), "nodejs", "node.exe")) {
		t.Skip("requires the Windows system Node installation")
	}
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	root, err := os.MkdirTemp(wd, "fixture-")
	if err != nil {
		t.Fatal(err)
	}
	if !filepath.IsAbs(root) || filepath.Dir(root) != wd {
		t.Fatal("unexpected fixture directory")
	}
	defer os.RemoveAll(root)
	t.Setenv("USERPROFILE", root)
	t.Setenv("NODE_OPTIONS", "--require=must-not-load")
	t.Setenv("CODEBUDDY_AUTH_TOKEN", "must-not-leak")
	pkg := filepath.Join(root, ".kettu", "harnesses", "codebuddy", cliVersion, "node_modules", "@tencent-ai", "codebuddy-code")
	write := func(name, content string) {
		t.Helper()
		file := filepath.Join(pkg, name)
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("package.json", `{"name":"@tencent-ai/codebuddy-code","version":"2.192.0"}`)
	write("dist/codebuddy-headless.js", "")
	write("bin/codebuddy", `
const assert = require('node:assert/strict')
const args = process.argv.slice(2)
const get = key => args[args.indexOf(key)+1]
assert.equal(process.env.CODEBUDDY_INTERNET_ENVIRONMENT, 'internal')
assert.equal(process.env.CODEBUDDY_AUTH_TOKEN, undefined)
assert.deepEqual(require('node:fs').readdirSync('.'), [])
assert.equal(get('--tools'), '')
assert.equal(get('--permission-mode'), 'dontAsk')
assert.ok(args.includes('--include-partial-messages') && args.includes('--strict-mcp-config'))
assert.equal(get('--setting-sources'), '')
assert.equal(JSON.parse(get('--settings')).disableAllHooks, true)
assert.ok(args.includes('--no-session-persistence'))
assert.equal(args.some(arg => arg.includes('fixture-user-data')), false)
const session = get('--session-id')
const emit = msg => console.log(JSON.stringify(msg))
console.error('fixture-private-stderr')
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const frame = JSON.parse(line)
  if (frame.type === 'control_request') {
    assert.equal(frame.request.environment, 'internal')
    assert.equal(frame.request.subtype, 'initialize')
    const response = { account: { userId: 'fixture-owner', token: 'private' }, currentModelId: 'model', models: [{id:'model'}] }
    emit({type:'control_response',response:{subtype:'success',request_id:frame.request_id,response}})
  } else {
    assert.equal(frame.session_id, session)
    assert.equal(JSON.parse(frame.message.content)[0].content, '/login fixture-user-data')
    emit({type:'system',subtype:'init',session_id:session,uuid:session,model:'model',permissionMode:'dontAsk',mcp_servers:[],tools:Array.from({length:71},(_,i)=>'FixtureTool'+i)})
    emit({type:'stream_event',session_id:session,event:{type:'content_block_delta',delta:{type:'text_delta',text:'OK'}}})
    emit({type:'result',subtype:'success',is_error:false,session_id:session,result:'OK'})
  }
})
`)
	for _, cancelled := range []bool{false, true} {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		session := filepath.Base(root)
		p, err := startCodeBuddy(ctx, session)
		if err != nil {
			cancel()
			t.Fatal(err)
		}
		func() {
			defer cancel()
			defer p.close()
			if code := p.initialize(demoUID, "model", session, false); code != "" {
				t.Fatal(code)
			}
			var s cliStream
			if cancelled {
				cancel()
				if s.read(p, session, "model").Code != "incomplete" {
					t.Fatal("cancel did not close the pipe")
				}
				return
			}
			if code := p.send(session, `[{"role":"user","content":"/login fixture-user-data"}]`); code != "" {
				t.Fatal(code)
			}
			if s.read(p, session, "model").Text != "OK" || !s.read(p, session, "model").Done {
				t.Fatal("bad pipe reply")
			}
		}()
		if _, err := os.Stat(filepath.Join(wd, "cli-"+session)); !os.IsNotExist(err) {
			t.Fatal("child working directory left behind")
		}
	}
}

func TestCLICompanionLifecycle(t *testing.T) {
	out, writer := io.Pipe()
	a := &app{out: &syncWriter{w: bufio.NewWriter(writer)}, quit: make(chan struct{})}
	replies := make(chan protocol.Reply, 16)
	go func() {
		lines := bufio.NewScanner(out)
		for lines.Scan() {
			var r protocol.Reply
			if json.Unmarshal(lines.Bytes(), &r) == nil {
				replies <- r
			}
		}
	}()
	defer writer.Close()
	defer out.Close()
	defer a.shutdown()
	next := func(id, code string) {
		t.Helper()
		select {
		case row := <-replies:
			m := row.Result.(map[string]any)
			c, _ := m["code"].(string)
			if row.ID != id || !row.OK || c != code || strings.Contains(fmt.Sprint(m), "fixture-private") {
				t.Fatalf("bad reply: %+v", row)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("actor did not reply", id)
		}
	}
	closed := make(chan struct{}, 5)
	var in bytes.Buffer
	launch := func(ctx context.Context, sid string) (*cliProcess, error) {
		r, w := io.Pipe()
		go func() {
			_, _ = io.WriteString(w, fakeInit(fakeLogin))
			<-ctx.Done()
			w.Close()
		}()
		return cliPipe(&in, r, func() { r.Close(); closed <- struct{}{} }), nil
	}
	call := func(kind, key, data string) {
		a.handleCLI(protocol.Request{Type: kind, Key: key, ID: kind, UID: demoUID, Model: demoModel, Site: "workbuddy", Data: data}, launch)
	}
	key := strings.Repeat("a", 32)
	call("cliCheck", key, "")
	next("cliCheck", "")
	if len(closed) != 1 || strings.Contains(in.String(), `"type":"user"`) {
		t.Fatal("probe sent chat or left a child")
	}
	call("cliOpen", key, "")
	next("cliOpen", "")
	call("cliOpen", key, "")
	next("cliOpen", "busy")
	call("cliPart", key, `[{"role":"user",`)
	next("cliPart", "")
	call("cliSend", key, `"content":"prompt"}]`)
	next("cliSend", "")
	call("cliRead", key, "")
	call("cliCancel", key, "")
	next("cliCancel", "")
	next("cliRead", "cancelled")
	if len(closed) != 2 || strings.Count(in.String(), "prompt") != 1 {
		t.Fatal("replay or child leak")
	}
	call("cliOpen", key, "")
	next("cliOpen", "")
	call("cliPart", key, strings.Repeat("x", cliBodyMax+1))
	next("cliPart", "size")
	call("cliOpen", key, "")
	next("cliOpen", "")
	a.shutdown()
	if len(closed) != 4 || len(a.chats) != 0 {
		t.Fatal("shutdown did not clean up")
	}
}
