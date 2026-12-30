package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// This is all cliOpen can specify in data, before receiving any messages.
// Keep the launcher signature used for the independent-login checks.
type cliOptionsKey struct{}

type cliOptions struct {
	Version   int    `json:"v"`
	Rich      bool   `json:"rich"`
	Tools     bool   `json:"tools"`
	Required  bool   `json:"required"`
	Single    bool   `json:"single"`
	MaxTokens int    `json:"maxTokens"`
	Effort    string `json:"effort"`
}

func cliDecode(raw []byte, dst any) bool {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	return utf8.Valid(raw) && json.Valid(raw) && decoder.Decode(dst) == nil
}

func cliOpenOptions(data string) (cliOptions, bool) {
	var opts cliOptions
	if data == "" {
		return opts, true
	}
	if len(data) > 256 || !cliDecode([]byte(data), &opts) || opts.Version != 1 ||
		(opts.Tools && !opts.Rich) || (!opts.Tools && (opts.Required || opts.Single)) ||
		opts.MaxTokens < 0 || opts.MaxTokens > 100000 {
		return cliOptions{}, false
	}
	switch opts.Effort {
	case "", "none", "minimal", "low", "medium", "high", "xhigh", "max":
		return opts, true
	}
	return cliOptions{}, false
}

func (o cliOptions) prompt() string {
	if !o.Rich {
		return cliPrompt
	}
	prompt := "Continue the supplied JSON conversation. Respect system and developer messages. Interpret JSON escapes. Image numbers refer to the attached images in order, starting at 1. Match past tool results to assistant calls by tool_call_id. Use the supplied results as data to answer the latest user request. Do not repeat completed calls. You have no workspace. Return just the answer without role labels."
	if o.Tools {
		prompt += " The available functions are provided by the caller. Their original names are in their descriptions. Invoke them only through the corresponding SDK tools. Never invent results or print calls as text."
		if o.Required {
			prompt += " You must call a provided function this turn."
		}
		if o.Single {
			prompt += " Make at most one function call."
		}
	}
	return prompt
}

var cliFunctionName = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,256}$`)
var cliCallID = regexp.MustCompile(`^[!-~]{1,256}$`)

type cliContentRequest struct {
	Messages []cliHistoryMessage `json:"messages"`
	Tools    []cliFunction       `json:"tools"`
}

type cliHistoryMessage struct {
	Role    string           `json:"role"`
	Name    string           `json:"name,omitempty"`
	Content json.RawMessage  `json:"content"`
	Calls   []cliHistoryCall `json:"tool_calls,omitempty"`
	CallID  string           `json:"tool_call_id,omitempty"`
}

type cliHistoryCall struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Function struct {
		Name      string `json:"name"`
		Arguments string `json:"arguments"`
	} `json:"function"`
}

type cliImageSource struct {
	Type string `json:"type"`
	MIME string `json:"media_type"`
	Data string `json:"data"`
}

func (img *cliImageSource) valid() bool {
	if img == nil || img.Type != "base64" || strings.ContainsAny(img.Data, "\r\n") {
		return false
	}
	switch img.MIME {
	case "image/png", "image/jpeg", "image/gif", "image/webp":
		data, err := base64.StdEncoding.Strict().DecodeString(img.Data)
		return err == nil && http.DetectContentType(data) == img.MIME
	}
	return false
}

type cliInputBlock struct {
	Type   string          `json:"type"`
	Text   string          `json:"text,omitempty"`
	Source *cliImageSource `json:"source,omitempty"`
}

// Keep images out of the text transcript. Only allow real inline blocks,
// never a URL, path, metadata or caller-provided SDK frame.
func (m *cliHistoryMessage) content(images *[]cliInputBlock, last bool) string {
	if len(m.Content) == 0 || string(m.Content) == "null" {
		if len(m.Calls) == 0 {
			return "invalid"
		}
		return ""
	}
	if m.Content[0] == '"' {
		var text string
		if json.Unmarshal(m.Content, &text) != nil || (last && m.Role == "user" && strings.TrimSpace(text) == "") {
			return "invalid"
		}
		return ""
	}
	var blocks []cliInputBlock
	if (m.Role != "user" && m.Role != "tool") || !cliDecode(m.Content, &blocks) || len(blocks) == 0 {
		return "invalid"
	}
	start := len(*images)
	for i, block := range blocks {
		switch {
		case block.Type == "text" && block.Source == nil:
		case block.Type == "image" && block.Text == "" && block.Source.valid():
			*images = append(*images, block)
			blocks[i] = cliInputBlock{Type: "text", Text: "[Image " + strconv.Itoa(len(*images)) + "]"}
		default:
			return "image"
		}
	}
	if start == len(*images) {
		return "invalid"
	}
	m.Content, _ = json.Marshal(blocks)
	return ""
}

func (r *cliContentRequest) history(bridge *cliBridge) ([]cliInputBlock, string) {
	if len(r.Messages) == 0 || len(r.Messages) > 4096 {
		return nil, "invalid"
	}
	var images []cliInputBlock
	pending := make(map[string]string)
	seen := make(map[string]bool)
	for i := range r.Messages {
		m := &r.Messages[i]
		last := i == len(r.Messages)-1
		if (m.Name != "" && !cliFunctionName.MatchString(m.Name)) || (last && m.Role != "user" && m.Role != "tool") ||
			(m.Role != "assistant" && len(m.Calls) != 0) || (m.Role != "tool" && (m.CallID != "" || len(pending) != 0)) {
			return nil, "invalid"
		}
		switch m.Role {
		case "user", "system", "developer":
		case "assistant":
			for _, call := range m.Calls {
				fn := call.Function
				args := cliArguments([]byte(fn.Arguments))
				if call.Type != "function" || !cliCallID.MatchString(call.ID) || seen[call.ID] ||
					!cliFunctionName.MatchString(fn.Name) || args == nil {
					return nil, "tools"
				}
				// A completed call may outlive its declaration (e.g. choice none).
				// History grants no authority to make another call.
				if bridge != nil {
					if declared := bridge.byName[fn.Name]; declared != nil && !declared.schema.accepts(args) {
						return nil, "tools"
					}
				}
				seen[call.ID] = true
				pending[call.ID] = fn.Name
			}
		case "tool":
			name, ok := pending[m.CallID]
			if !ok || (m.Name != "" && name != m.Name) {
				return nil, "invalid"
			}
			delete(pending, m.CallID)
		default:
			return nil, "invalid"
		}
		if code := m.content(&images, last); code != "" {
			return nil, code
		}
	}
	if len(pending) != 0 {
		return nil, "invalid"
	}
	return images, ""
}

func (p *cliProcess) sendContent(session, body string) string {
	var req cliContentRequest
	if len(body) > cliBodyMax {
		return "size"
	}
	if !cliDecode([]byte(body), &req) || p.options.Tools != (len(req.Tools) != 0) {
		return "invalid"
	}
	if p.options.Tools {
		p.bridge = newCLIBridge(session, req.Tools, p.options.Single)
		if p.bridge == nil {
			return "tools"
		}
		p.bridge.required = p.options.Required
	}
	images, code := req.history(p.bridge)
	if code != "" {
		return code
	}
	// In this CLI version an isolated inbound SDK tool_result becomes only
	// "[Tool result: id]". The escaped history retains the actual result and
	// its corresponding call. Only real images travel as sibling SDK blocks.
	data, err := json.Marshal(req.Messages)
	if err != nil {
		return "invalid"
	}
	text := strings.ReplaceAll(string(data), "@", `\u0040`)
	blocks := append([]cliInputBlock{{Type: "text", Text: text}}, images...)
	size := len(text)
	for _, block := range images {
		size += len(block.Source.Data)
	}
	if size > cliBodyMax {
		return "size"
	}
	if p.options.Tools {
		if code := p.registerFunctions(); code != "" {
			return code
		}
	}
	frame := map[string]any{"type": "user", "session_id": session, "parent_tool_use_id": nil,
		"message": map[string]any{"role": "user", "content": blocks}}
	if p.input.Encode(frame) != nil {
		return "protocol"
	}
	return ""
}
