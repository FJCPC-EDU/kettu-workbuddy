package main

import (
	"encoding/json"
	"strings"
	"unicode/utf8"
)

// CodeBuddy 2.192.0 stream-json, as in the installed CLI's control-signal and
// stream-json protocol declarations. Authenticate is exclusive to an explicit
// new private login. Chat never authenticates, logs out or switches accounts.
const cliPrompt = "Answer only the last user message of the following text conversation. The input is a JSON array in chronological order. Interpret JSON escapes and respect the system and developer messages. Earlier user and assistant messages are history. Return just the answer, without role labels. You have no tools or workspace."

// Same signed-in predicate as the official authenticate helper, without ever
// materializing the value as a credential or sending it back to the plugin.
type loginPresent bool

func (ok *loginPresent) UnmarshalJSON(raw []byte) error {
	*ok = len(raw) > 2 && raw[0] == '"'
	return nil
}

type cliAccount struct {
	UserID       string       `json:"userId"`
	UID          string       `json:"uid"`
	SignedIn     loginPresent `json:"token"`
	EnterpriseID string       `json:"enterpriseId"`
	Type         string       `json:"type"`
	Environment  string       `json:"environment"`
}

func (a *cliAccount) verify(uid, environment string) string {
	if a == nil || !bool(a.SignedIn) || !validCLIUID(a.UserID) {
		return "login"
	}
	if a.UserID != uid || (a.UID != "" && a.UID != uid) || a.EnterpriseID != "" || (a.Type != "" && !strings.EqualFold(a.Type, "personal")) ||
		(environment != "" && environment != "internal") || (a.Environment != "" && a.Environment != "internal") {
		return "mismatch"
	}
	return ""
}

type cliControl struct {
	SDK         *cliSDKConfig `json:"sdkMcpServers"`
	Account     *cliAccount   `json:"account"`
	Userinfo    *cliAccount   `json:"userinfo"`
	Success     bool          `json:"success"`
	Environment string        `json:"environment"`
	Models      []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"models"`
	AvailableModels []struct {
		ID string `json:"modelId"`
	} `json:"availableModels"`
	RawModels []cliRawModel `json:"rawModels"`
	AuthState struct {
		URL   string `json:"authUrl"`
		State string `json:"state"`
	} `json:"authState"`
	Current string `json:"currentModelId"`
	Model   string `json:"model"`
	Session string `json:"session_id"`
}

func (p *cliProcess) control(id string, request map[string]any) (cliControl, string) {
	msg := map[string]any{"type": "control_request", "request_id": id, "request": request}
	if p.input.Encode(msg) != nil {
		return cliControl{}, "protocol"
	}
	sawLoginURL := false
	for p.output.Scan() {
		var frame struct {
			Type    string            `json:"type"`
			Subtype string            `json:"subtype"`
			Event   string            `json:"event"`
			Servers []string          `json:"servers"`
			Count   int               `json:"total_count"`
			Total   int               `json:"total"`
			Denials []json.RawMessage `json:"permission_denials"`
			Request struct {
				Subtype string `json:"subtype"`
				cliControl
			} `json:"request"`
			Response struct {
				ID      string     `json:"request_id"`
				Subtype string     `json:"subtype"`
				Data    cliControl `json:"response"`
			} `json:"response"`
		}
		if json.Unmarshal(p.output.Bytes(), &frame) != nil {
			break
		}
		if len(frame.Denials) > 0 {
			return cliControl{}, "denied"
		}
		if id == "functions" && p.bridge != nil && (frame.Type == "control_request" || (frame.Type == "system" && frame.Subtype == "mcp_status")) {
			var f cliFrame
			if json.Unmarshal(p.output.Bytes(), &f) != nil {
				return cliControl{}, "protocol"
			}
			if f.Type == "control_request" {
				if code := p.sdkRequest(&f, false); code != "" {
					return cliControl{}, code
				}
			} else if !p.bridge.validStatus(&f) {
				return cliControl{}, "tools"
			}
			continue
		}
		if frame.Type == "system" && frame.Subtype == "mcp_status" && (frame.Event == "server" || len(frame.Servers) > 0 || frame.Count != 0 || frame.Total != 0) {
			return cliControl{}, "tools"
		}
		if frame.Type == "system" && (frame.Subtype == "mcp_status" || frame.Subtype == "keepalive" || frame.Subtype == "status") {
			continue
		}
		if frame.Type == "control_request" {
			// The Windows client opens the browser itself. Never forward its
			// URL, login state, account data or control frames to Kettu.
			if id == "login" {
				switch frame.Request.Subtype {
				case "auth_url_callback":
					state := frame.Request.AuthState
					if sawLoginURL || !cliOfficialLoginURL(state.URL, state.State) {
						return cliControl{}, "login"
					}
					sawLoginURL = true
					continue
				case "auth_result_callback":
					if !sawLoginURL || !frame.Request.Success {
						return cliControl{}, "login"
					}
					return frame.Request.cliControl, ""
				}
			}
			return cliControl{}, "tools"
		}
		if frame.Type != "control_response" || frame.Response.ID != id || frame.Response.Subtype != "success" {
			break
		}
		// Only the two official browser callbacks can complete a login.
		if id == "login" {
			return cliControl{}, "login"
		}
		return frame.Response.Data, ""
	}
	return cliControl{}, "protocol"
}

func (p *cliProcess) initControl(probe bool) (cliControl, string) {
	return p.control("init", map[string]any{
		"subtype": "initialize", "environment": "internal", "hasPrompt": !probe,
		"systemPrompt": p.options.prompt(), "hooks": map[string]any{}, "sdkMcpServers": []string{}, "agents": map[string]any{},
	})
}

func (p *cliProcess) authenticate(uid string) string {
	_, code := p.signIn(uid)
	return code
}

func (p *cliProcess) signIn(uid string) (string, string) {
	init, code := p.initControl(true)
	if code != "" {
		return "", code
	}
	// A fresh profile must be empty, even if the default login would match.
	if (init.Environment != "" && init.Environment != "internal") || (init.Account != nil && (bool(init.Account.SignedIn) || init.Account.UserID != "" || init.Account.UID != "")) {
		return "", "mismatch"
	}
	// The SDK's external browser method and the China environment are separate.
	result, code := p.control("login", map[string]any{"subtype": "authenticate", "methodId": "external", "environment": "internal"})
	if code != "" {
		return "", code
	}
	return result.Userinfo.loginUID(uid, result.Environment)
}

func (p *cliProcess) initialize(uid, model, session string, probe bool) string {
	init, code := p.initControl(probe)
	if code != "" {
		return code
	}
	if code := init.Account.verify(uid, init.Environment); code != "" {
		return code
	}
	if probe {
		return ""
	}
	for _, m := range init.Models {
		if m.ID != model {
			continue
		}
		if init.Current == model {
			return ""
		}
		selected, code := p.control("model", map[string]any{"subtype": "set_model", "session_id": session, "model": m.ID})
		if code != "" {
			return code
		}
		if selected.Model == model && selected.Session == session {
			return ""
		}
		return "model"
	}
	return "model"
}

type cliMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func (p *cliProcess) send(session, body string) string {
	if p.options.Rich {
		return p.sendContent(session, body)
	}
	var messages []cliMessage
	d := json.NewDecoder(strings.NewReader(body))
	d.DisallowUnknownFields()
	if !utf8.ValidString(body) || !json.Valid([]byte(body)) || d.Decode(&messages) != nil || len(messages) == 0 || len(messages) > 4096 || messages[len(messages)-1].Role != "user" {
		return "invalid"
	}
	for _, m := range messages {
		switch m.Role {
		case "user", "assistant", "system", "developer":
		default:
			return "tools"
		}
	}
	// Never treat the supplied message or history as CLI frames, slash commands,
	// @file references or context markup. One plain user input per child, even
	// for continuations. No shared process, resume lookup or transcript replay.
	data, err := json.Marshal(messages)
	if err != nil {
		return "invalid"
	}
	text := strings.ReplaceAll(string(data), "@", `\u0040`)
	if len(text) > cliBodyMax {
		return "size"
	}
	frame := map[string]any{"type": "user", "session_id": session, "parent_tool_use_id": nil,
		"message": cliMessage{Role: "user", Content: text}}
	if p.input.Encode(frame) != nil {
		return "protocol"
	}
	return ""
}
