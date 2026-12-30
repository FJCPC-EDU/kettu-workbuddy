package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"kettu-workbuddy/native/protocol"
)

// Synthetic replay of the public CodeBuddy stream-json and SDK MCP protocols.
// No CLI subprocess, network connection, plugin state or real transcript.
const cbPrompt = `{"messages":[{"role":"user","content":"fixture-question"}],"tools":[{"name":"sample.lookup","description":"fixture-description","parameters":{"type":"object","required":["k"],"properties":{"k":{"type":"string"}},"additionalProperties":false}},{"name":"sample-lookup"}]}`
const cbGrant = `{"type":"control_response","response":{"request_id":"functions","subtype":"success","response":{"sdkMcpServers":{"added":["wb"],"removed":[],"errors":{}}}}}`
const cbInventory = `{"type":"system","subtype":"init","session_id":"sid","model":"model","permissionMode":"dontAsk","tools":["SomeBuiltin","mcp__wb__f0","mcp__wb__f1"],"mcp_servers":[{"name":"wb","status":"connected"}]}`
const cbAssistant = `{"type":"assistant","session_id":"sid","message":{"stop_reason":"tool_use","content":[{"type":"tool_use","id":"a","name":"mcp__wb__f0","input":{"k":"arg"}}]}}`
const cbPermission = `{"type":"control_request","request_id":"approve","request":{"subtype":"can_use_tool","tool_name":"mcp__wb__f0","input":{"k":"arg"},"tool_use_id":"a"}}`
const cbReceipt = `{"type":"user","session_id":"sid","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"a","is_error":false,"content":[{"type":"text","text":"fixture-receipt"}]}]}}`
const cbLimit = `{"type":"result","session_id":"sid","subtype":"error_during_execution","is_error":true,"errors":["Max turns (1) exceeded"],"usage":{"input_tokens":101,"output_tokens":1},"permission_denials":[]}`
const cbSuccess = `{"type":"result","session_id":"sid","subtype":"success","is_error":false,"result":"","_meta":{"codebuddy.ai/finishReason":"tool_calls"}}`

func cbRPC(id int, method, params string) string {
	msgID := fmt.Sprintf(`"id":%d,`, id)
	if id < 0 {
		msgID = ""
	}
	return fmt.Sprintf(`{"type":"control_request","request_id":"rpc%d","request":{"subtype":"mcp_message","server_name":"wb","message":{"jsonrpc":"2.0",%s"method":%q,"params":%s}}}`, id, msgID, method, params)
}

func cbInvoke(id int, name, args string) string {
	return cbRPC(id, "tools/call", fmt.Sprintf(`{"name":%q,"arguments":%s,"_meta":{"trace":"fixture-hidden"}}`, name, args))
}

func cbHandshake() []string {
	return []string{
		cbRPC(0, "initialize", `{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"wb","version":"1.0.0"}}`),
		cbRPC(-1, "notifications/initialized", "{}"),
		cbRPC(1, "tools/list", "{}"),
	}
}

func cbPipe(t *testing.T, prompt string, single bool, frames ...string) (*cliProcess, *bytes.Buffer) {
	t.Helper()
	var writes bytes.Buffer
	p := cliPipe(&writes, strings.NewReader(strings.Join(frames, "\n")), func() {})
	p.options = cliOptions{Rich: true, Tools: true, Single: single}
	if code := p.send("sid", prompt); code != "" {
		t.Fatalf("send: %s", code)
	}
	return p, &writes
}

func cbRequest(t *testing.T, frames ...string) (*cliProcess, *bytes.Buffer) {
	t.Helper()
	prefix := append(cbHandshake(), cbGrant, cbInventory)
	return cbPipe(t, cbPrompt, false, append(prefix, frames...)...)
}

func TestCodeBuddyMCPRoundTrip(t *testing.T) {
	// The CLI can attach the server before OR after it acknowledges the SDK
	// update. It may reuse content block indices and emit assistant snapshots.
	for _, early := range []bool{true, false} {
		frames := []string{cbGrant}
		if early {
			frames = append(cbHandshake(), cbGrant)
		} else {
			frames = append(frames, cbHandshake()...)
		}
		frames = append(frames,
			`{"type":"system","subtype":"mcp_status","event":"start","servers":["wb"],"total_count":1}`,
			`{"type":"system","subtype":"mcp_status","event":"server","name":"wb","state":"ready","total":1}`,
			`{"type":"system","subtype":"mcp_status","event":"finish","failed":[],"timed_out":[]}`,
			cbInventory,
			`{"type":"stream_event","session_id":"sid","event":{"type":"message_start","message":{"content":[]}}}`,
			`{"type":"stream_event","session_id":"sid","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"intro"}}}`,
			`{"type":"stream_event","event":{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","name":"mcp__wb__f0","id":"a","input":{}}}}`,
			`{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"k\":"}}}`,
			`{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\"arg\"}"}}}`,
			`{"type":"stream_event","event":{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","name":"mcp__wb__f1","id":"b","input":{}}}}`,
			`{"type":"stream_event","event":{"type":"content_block_stop","index":1}}`,
			`{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"tool_use"}}}`,
			`{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"end_turn"}}}`,
			`{"type":"stream_event","event":{"type":"message_stop"}}`,
			`{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"fixture-reasoning"},{"type":"text","text":"intro"}]}}`,
			cbAssistant, cbAssistant,
			`{"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__wb__f1","id":"b","input":{}}]}}`,
			cbPermission, cbInvoke(2, "f1", "{}"), cbInvoke(3, "f0", `{"k":"arg"}`),
			strings.Replace(cbReceipt, `"a"`, `"b"`, 1), cbReceipt,
			`{"type":"system","subtype":"usage_update","session_id":"sid","_meta":{"codebuddy.ai/turnUsage":{"scope":"turn","total":{"usage":{"input_tokens":12,"output_tokens":9,"cache_read_input_tokens":4},"credits":0.25,"creditStatus":"known"}}}}`,
			cbLimit)
		p, writes := cbPipe(t, cbPrompt, false, frames...)
		var s cliStream
		if got := s.read(p, "sid", "model"); got.Text != "intro" {
			t.Fatalf("preamble: %s", got.Code)
		}
		for _, want := range []cliCallChunk{{0, "a", "sample.lookup", `{"k":"arg"}`}, {1, "b", "sample-lookup", "{}"}} {
			got := s.read(p, "sid", "model")
			if got.Call == nil || *got.Call != want || got.Done || got.Text != "" {
				t.Fatalf("call %d: %s", want.Index, got.Code)
			}
		}
		got := s.read(p, "sid", "model")
		if !got.Done || got.Finish != "tool_calls" || got.Usage == nil || got.Usage.Input != 12 || got.Usage.Cached != 4 || got.Credits == nil || *got.Credits != 0.25 {
			t.Fatal("missing terminal or duplicate usage")
		}
		cbCheckWrites(t, writes.String())
	}
}

func cbCheckWrites(t *testing.T, data string) {
	t.Helper()
	if strings.Contains(data, "fixture-hidden") || strings.Contains(data, "fixture-receipt") || strings.Contains(data, "fixture-reasoning") || strings.Contains(data, "command") {
		t.Fatal("leaked metadata, history or command")
	}
	lines := strings.Split(strings.TrimSpace(data), "\n")
	if len(lines) != 8 || !strings.Contains(lines[0], `"sdkMcpServers":["wb"]`) {
		t.Fatal("unexpected protocol writes")
	}
	for _, line := range lines[1:] {
		var frame struct {
			Response struct {
				ID   string `json:"request_id"`
				Data struct {
					Allowed bool `json:"allowed"`
					RPC     struct {
						ID     json.RawMessage `json:"id"`
						Result struct {
							Tools []cliMCPTool `json:"tools"`
						} `json:"result"`
					} `json:"mcp_response"`
				} `json:"response"`
			} `json:"response"`
		}
		if json.Unmarshal([]byte(line), &frame) != nil {
			t.Fatal("bad frame")
		}
		rpc := frame.Response.Data.RPC
		switch frame.Response.ID {
		case "rpc0":
			if string(rpc.ID) != "0" || !strings.Contains(line, "2025-11-25") {
				t.Fatal("bad handshake")
			}
		case "rpc-1":
			if len(rpc.ID) != 0 || !strings.Contains(line, "mcp_response") {
				t.Fatal("notification response collided with initialization")
			}
		case "rpc1":
			list := rpc.Result.Tools
			if len(list) != 2 || list[0].Name != "f0" || list[1].Name != "f1" || !strings.Contains(list[0].Description, "sample.lookup") || list[0].InputSchema["type"] != "object" {
				t.Fatal("bad descriptions")
			}
		case "approve":
			if !frame.Response.Data.Allowed {
				t.Fatal("SDK permission not granted")
			}
		}
	}
}

func TestCodeBuddyRejectedActivity(t *testing.T) {
	rpc := cbInvoke(2, "f0", `{"k":"arg"}`)
	for _, tc := range []struct {
		name, code string
		frames     []string
	}{
		{"malformed object", "arguments", []string{cbInvoke(2, "f0", "[]")}},
		{"missing parameter", "arguments", []string{cbInvoke(2, "f0", "{}")}},
		{"wrong type", "arguments", []string{cbInvoke(2, "f0", `{"k":42}`)}},
		{"unrequested parameter", "arguments", []string{cbInvoke(2, "f0", `{"k":"arg","z":0}`)}},
		{"unexpected alias", "tools", []string{cbInvoke(2, "f3", "{}")}},
		{"wrong server", "tools", []string{strings.Replace(rpc, `"wb"`, `"other"`, 1)}},
		{"file read", "tools", []string{cbRPC(2, "resources/read", `{}`)}},
		{"CLI permission", "tools", []string{strings.Replace(cbPermission, "mcp__wb__f0", "Bash", 1)}},
		{"CLI tool", "tools", []string{strings.Replace(cbAssistant, "mcp__wb__f0", "Read", 1)}},
		{"foreign session", "protocol", []string{strings.Replace(cbAssistant, "sid", "elsewhere", 1)}},
		{"foreign agent", "tools", []string{strings.Replace(cbPermission, `"input"`, `"agent_id":"child","input"`, 1)}},
		{"hook", "tools", []string{strings.Replace(cbPermission, "can_use_tool", "hook_callback", 1)}},
		{"plugin", "tools", []string{`{"type":"system","subtype":"status","plugins":["unapproved"]}`}},
		{"bad server", "tools", []string{`{"type":"system","subtype":"mcp_status","event":"server","name":"other","state":"ready"}`}},
		{"unsolicited result", "tools", []string{cbReceipt}},
		{"missing call", "incomplete", []string{cbAssistant, cbSuccess}},
		{"missing assistant", "incomplete", []string{rpc, cbSuccess}},
		{"mismatched arguments", "arguments", []string{cbAssistant, cbInvoke(2, "f0", `{"k":"other"}`), cbSuccess}},
		{"duplicate control", "tools", []string{rpc, rpc}},
		{"truncated", "incomplete", []string{cbAssistant, rpc, cbReceipt}},
		{"denied", "denied", []string{cbAssistant, rpc, cbReceipt, strings.Replace(cbLimit, "[]", `[{"tool_input":"fixture-hidden"}]`, 1)}},
		{"aborted", "cancelled", []string{cbAssistant, rpc, cbReceipt, strings.Replace(cbSuccess, `"result":""`, `"terminal_reason":"aborted_tools"`, 1)}},
		{"no receipt at limit", "failed", []string{cbAssistant, rpc, cbLimit}},
		{"generic error", "failed", []string{cbAssistant, rpc, cbReceipt, strings.Replace(cbLimit, "Max turns (1) exceeded", "fixture-failure", 1)}},
		{"limit with another error", "login", []string{cbAssistant, rpc, cbReceipt, strings.Replace(cbLimit, `"errors"`, `"errors_info":[{"status":401}],"errors"`, 1)}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, _ := cbRequest(t, tc.frames...)
			if got := new(cliStream).read(p, "sid", "model"); got != (cliReply{Code: tc.code}) {
				t.Fatalf("got %q instead of %q", got.Code, tc.code)
			}
		})
	}
}

func TestCodeBuddyCallLimitAndLargeArguments(t *testing.T) {
	p, _ := cbPipe(t, cbPrompt, true, append(cbHandshake(), cbGrant, cbInventory, cbAssistant, strings.Replace(cbAssistant, `"a"`, `"b"`, 1))...)
	if code := new(cliStream).read(p, "sid", "model").Code; code != "choice" {
		t.Fatal("accepted a second call")
	}
	args := `{"k":"` + strings.Repeat("a", (64<<10)-7) + "🌎" + strings.Repeat("x", 300000) + `"}`
	p, _ = cbRequest(t, strings.Replace(cbAssistant, `{"k":"arg"}`, args, 1), cbInvoke(2, "f0", args), cbReceipt, cbSuccess)
	var s cliStream
	var out strings.Builder
	for {
		got := s.read(p, "sid", "model")
		if got.Done {
			break
		}
		if got.Call == nil || len(got.Call.Arguments) > 64<<10 || !utf8.ValidString(got.Call.Arguments) || (out.Len() == 0) != (got.Call.ID == "a") {
			t.Fatalf("bad argument chunk: %s", got.Code)
		}
		out.WriteString(got.Call.Arguments)
	}
	if out.String() != args {
		t.Fatal("argument corrupted")
	}
}

func TestCodeBuddyImagesAndResultHistory(t *testing.T) {
	canvas := image.NewRGBA(image.Rect(0, 0, 1, 1))
	for mime, encode := range map[string]func(io.Writer) error{
		"image/png":  func(w io.Writer) error { return png.Encode(w, canvas) },
		"image/jpeg": func(w io.Writer) error { return jpeg.Encode(w, canvas, nil) },
		"image/gif":  func(w io.Writer) error { return gif.Encode(w, canvas, nil) },
		"image/webp": func(w io.Writer) error {
			_, err := io.WriteString(w, "RIFF\x16\x00\x00\x00WEBPVP8L\x0a\x00\x00\x00\x2f\x00\x00\x00\x00\x88\x88\x08\x44\x44")
			return err
		},
	} {
		t.Run(mime, func(t *testing.T) {
			var img, writes bytes.Buffer
			if encode(&img) != nil {
				t.Fatal("synthetic image")
			}
			data := base64.StdEncoding.EncodeToString(img.Bytes())
			body := fmt.Sprintf(`{"messages":[{"role":"user","content":[{"type":"text","text":"/login @file <tag>"},{"type":"image","source":{"type":"base64","media_type":%q,"data":%q}}]},{"role":"assistant","tool_calls":[{"id":"one","type":"function","function":{"name":"ask","arguments":"{}"}}],"content":null},{"role":"tool","tool_call_id":"one","content":"real-fixture-result @file\n/exit"}],"tools":[]}`, mime, data)
			p := cliPipe(&writes, strings.NewReader(""), func() {})
			p.options.Rich = true
			if code := p.send("sid", body); code != "" {
				t.Fatal(code)
			}
			var got struct {
				Type    string
				Message struct {
					Role    string
					Content []cliInputBlock
				}
			}
			if json.Unmarshal(writes.Bytes(), &got) != nil || got.Type != "user" || got.Message.Role != "user" || len(got.Message.Content) != 2 {
				t.Fatal("not an SDK image input")
			}
			text, block := got.Message.Content[0], got.Message.Content[1]
			if block.Type != "image" || block.Source.Type != "base64" || block.Source.MIME != mime || block.Source.Data != data {
				t.Fatal("image changed")
			}
			if text.Type != "text" || strings.Contains(text.Text, data) || strings.ContainsAny(text.Text, "@<\n") || !strings.Contains(text.Text, "[Image 1]") || !strings.Contains(text.Text, "real-fixture-result") || !strings.Contains(text.Text, `"tool_call_id":"one"`) {
				t.Fatal("unescaped or lost tool result")
			}
			for _, bad := range []string{strings.Replace(body, data, "https://example.invalid", 1), strings.Replace(body, data, "SGk=", 1), strings.Replace(body, "base64", "url", 1), strings.Replace(body, "media_type", "path", 1), strings.Replace(body, `"tool_call_id":"one"`, `"tool_call_id":"wrong"`, 1), strings.Replace(body, `"type":"image"`, `"type":"tool_use"`, 1)} {
				writes.Reset()
				if p.send("sid", bad) == "" || writes.Len() != 0 {
					t.Fatal("accepted dangerous image or unpaired history")
				}
			}
		})
	}
}

func TestCodeBuddySchemaAndIsolation(t *testing.T) {
	var defs []cliFunction
	if json.Unmarshal([]byte(`[{"name":"nested","parameters":{"type":"object","$defs":{"key":{"type":"string","pattern":"^[ab]+$","minLength":2}},"properties":{"pair":{"type":"array","items":{"$ref":"#/$defs/key"},"minItems":2,"uniqueItems":true},"opt":{"oneOf":[{"type":"integer","minimum":2},{"enum":["alt"]}]}},"required":["pair"],"additionalProperties":false}}]`), &defs) != nil {
		t.Fatal("schema fixture")
	}
	b := newCLIBridge("sid", defs, false)
	if b == nil {
		t.Fatal("schema rejected")
	}
	_, code := b.invocation("mcp__wb__f0", []byte(`{"pair":["ab","ba"],"opt":"alt"}`))
	if code != "" {
		t.Fatal(code)
	}
	for _, raw := range []string{`{"pair":["aa","aa"]}`, `{"pair":["aa","c"]}`, `{"pair":["a"]}`, `{"pair":["aa","bb"],"opt":1}`, `{"pair":["aa","bb"],"opt":3.2}`, `{"x":1}`} {
		if _, code := b.invocation("mcp__wb__f0", []byte(raw)); code != "arguments" {
			t.Fatal("bad argument accepted")
		}
	}
	for _, schema := range []string{`{"$ref":"https://example.invalid/defs"}`, `{"$ref":"file:///x"}`, `{"$ref":"#/default","default":{"required":[42]}}`, `{"type":"string"}`, `{"properties":{"x":{"pattern":"["}}}`, `{"required":[9]}`} {
		p := cliPipe(io.Discard, strings.NewReader(""), func() {})
		p.options = cliOptions{Rich: true, Tools: true}
		if p.send("sid", strings.Replace(cbPrompt, `{"name":"sample-lookup"}`, `{"name":"sample-lookup","parameters":`+schema+`}`, 1)) != "tools" {
			t.Fatal("bad schema accepted")
		}
	}
	a := make([]cliFunction, 1000)
	for i := range a {
		a[i] = cliFunction{Name: fmt.Sprintf("fn_%d", i), Description: strings.Repeat("d", 500)}
	}
	other := newCLIBridge("separate", a, false)
	if len(other.tools) != len(a) || other.aliases["f0"].Name != "fn_0" || b.aliases["f0"].Name != "nested" || len(other.aliases) != len(a) {
		t.Fatal("aliases shared between turns")
	}
}

func TestCodeBuddyConfigAndChoiceErrors(t *testing.T) {
	text := `{"type":"result","subtype":"success","session_id":"sid","is_error":false,"result":"answer"}`
	for _, tc := range []struct {
		code     string
		required bool
		frames   []string
	}{
		{"incomplete", false, []string{cbGrant, cbInventory, text}},
		{"login", false, []string{cbGrant, `{"type":"result","session_id":"sid","subtype":"error_during_execution","is_error":true,"errors_info":[{"status":401}]}`}},
		{"choice", true, append(cbHandshake(), cbGrant, cbInventory, text)},
		{"", false, append(cbHandshake(), cbGrant, cbInventory, text)},
	} {
		p := cliPipe(io.Discard, strings.NewReader(strings.Join(tc.frames, "\n")), func() {})
		p.options = cliOptions{Version: 1, Rich: true, Tools: true, Required: tc.required}
		if code := p.send("sid", cbPrompt); code != "" {
			t.Fatal(code)
		}
		got := new(cliStream).read(p, "sid", "model")
		if got.Code != tc.code || (got.Code == "" && got.Text != "answer") {
			t.Fatalf("got %q, expected %q", got.Code, tc.code)
		}
	}

	invalid := `{"role":"assistant","tool_calls":[{"type":"function","id":"a","function":{"name":"sample.lookup","arguments":"{}"}}],"content":null},{"role":"tool","tool_call_id":"a","content":"fixture-history"}`
	for _, tc := range []struct{ body, frames, code string }{
		{strings.Replace(cbPrompt, `{"role":"user","content":"fixture-question"}`, invalid, 1), "", "tools"},
		{cbPrompt, strings.Replace(cbGrant, `["wb"]`, `["other"]`, 1), "protocol"},
		{cbPrompt, strings.Replace(cbHandshake()[0], `"wb"`, `"other"`, 1), "activity"},
		{cbPrompt, cbPermission, "activity"},
	} {
		var in bytes.Buffer
		p := cliPipe(&in, strings.NewReader(tc.frames), func() {})
		p.options = cliOptions{Version: 1, Rich: true, Tools: true}
		if code := p.send("sid", tc.body); code != tc.code || strings.Contains(in.String(), "fixture-") {
			t.Fatalf("unsafe preflight: %q", code)
		}
	}
}

func TestCodeBuddyLaunchFlags(t *testing.T) {
	for _, data := range []string{`{"v":2}`, `{"tools":true}`, `{"v":1,"tools":true}`, `{"v":1,"effort":"--extra"}`, `{"v":1,"maxTokens":-1}`, `{"v":1,"maxTokens":100001}`, `{"v":1,"rich":true,"command":"no"}`, `{"v":1,"rich":true,"env":{}}`, `{"v":1,"single":true}`} {
		if _, ok := cliOpenOptions(data); ok {
			t.Fatal("invalid launch options")
		}
	}
	opts, ok := cliOpenOptions(`{"v":1,"rich":true,"tools":true,"required":true,"single":true,"maxTokens":123,"effort":"low"}`)
	if !ok || !strings.Contains(opts.prompt(), "must call") {
		t.Fatal("lost options")
	}
	plain, ok := cliOpenOptions(`{"v":1,"rich":false}`)
	if !ok || !strings.Contains(strings.Join(plain.args("bin", "sid"), "|"), "--setting-sources|none|") {
		t.Fatal("text requested the default settings sources")
	}
	cmd := strings.Join(opts.args("bin", "sid"), "|")
	for _, flag := range []string{"--tools|mcp__wb__*", "--allowedTools|mcp__wb__*", "--permission-mode|dontAsk", "--max-turns|1", "--strict-mcp-config", "--setting-sources|none", "--no-plugin-management", "--no-session-persistence", "--effort|low", `"enabledPlugins":{}`, `"disableAllHooks":true`} {
		if !strings.Contains(cmd, flag) {
			t.Fatal("missing launch guard", flag)
		}
	}
	for _, flag := range []string{"--mcp-config", "--dangerously", "--resume", "--request-timeout", "fixture-description", "fn_0", "agent-sdk", "Bash", "--plugin-dir"} {
		if strings.Contains(cmd, flag) {
			t.Fatal("unsafe launch flags")
		}
	}
}

func TestCodeBuddyCancelDuringRegistration(t *testing.T) {
	a, next := cliTestApp(t)
	started := make(chan struct{})
	closed := make(chan struct{})
	launch := func(ctx context.Context, session, profile string) (*cliProcess, error) {
		if opts, _ := ctx.Value(cliOptionsKey{}).(cliOptions); !opts.Tools || opts.MaxTokens != 24 {
			t.Error("options did not reach launch")
		}
		r, w := io.Pipe()
		go func() {
			defer w.Close()
			_, _ = io.WriteString(w, fakeInit(fakeLogin))
			_, _ = io.WriteString(w, cbHandshake()[0]+"\n")
			close(started)
			<-ctx.Done()
		}()
		return cliPipe(io.Discard, r, func() { r.Close(); close(closed) }), nil
	}
	send := func(kind, data string) {
		a.handleCLI(protocol.Request{Type: kind, ID: kind, Key: strings.Repeat("b", 32), UID: demoUID, Site: "workbuddy", Model: demoModel, Data: data}, launch)
	}
	send("cliOpen", `{"v":1,"rich":true,"tools":true,"maxTokens":24}`)
	next("cliOpen", "")
	send("cliPart", cbPrompt[:20])
	next("cliPart", "")
	send("cliSend", cbPrompt[20:])
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("registration did not start")
	}
	send("cliCancel", "")
	next("cliCancel", "")
	next("cliSend", "cancelled")
	select {
	case <-closed:
	case <-time.After(3 * time.Second):
		t.Fatal("child leaked")
	}
}
