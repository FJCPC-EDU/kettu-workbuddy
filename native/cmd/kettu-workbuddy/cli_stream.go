package main

import (
	"encoding/json"
	"regexp"
	"strings"
	"unicode/utf8"
)

// These fields are cumulative snapshots. A fresh CLI process serves one turn.
type cliUsage struct {
	Input   int64 `json:"input_tokens"`
	Output  int64 `json:"output_tokens"`
	Created int64 `json:"cache_creation_input_tokens"`
	Cached  int64 `json:"cache_read_input_tokens"`
}

type cliTotal struct {
	Usage        *cliUsage `json:"usage"`
	Credits      *float64  `json:"credits"`
	CreditStatus string    `json:"creditStatus"`
}

type cliBlock struct {
	Type string `json:"type"`
	Text string `json:"text"`
	Stop string `json:"stop_reason"`
}

type cliUsageStage struct {
	Source string `json:"source"`
}

// Keep server activity out of the usage object sent to QuickJS.
type cliReportedUsage struct {
	cliUsage
	ServerTools struct {
		Search int64 `json:"web_search_requests"`
	} `json:"server_tool_use"`
}

type cliAssistant struct {
	Stop    string           `json:"stop_reason"`
	Content []cliBlock       `json:"content"`
	Usage   cliReportedUsage `json:"usage"`
}

func (m cliAssistant) textOnly() bool {
	for _, b := range m.Content {
		if b.Type != "text" && b.Type != "thinking" && b.Type != "redacted_thinking" {
			return false
		}
	}
	return !cliToolStop(m.Stop) && m.Usage.ServerTools.Search == 0
}

func cliToolStop(reason string) bool {
	return reason == "tool_use" || reason == "tool_calls" || reason == "function_call"
}

type cliFrame struct {
	Type        string            `json:"type"`
	Subtype     string            `json:"subtype"`
	Session     string            `json:"session_id"`
	Model       string            `json:"model"`
	Tools       []string          `json:"tools"`
	Mode        string            `json:"permissionMode"`
	Servers     []json.RawMessage `json:"mcp_servers"`
	Unavailable []json.RawMessage `json:"mcp_servers_unavailable"`
	Plugins     []json.RawMessage `json:"plugins"`
	Parent      string            `json:"parent_tool_use_id"`
	// The system mcp_status handshake uses a string event, stream_event an object.
	Event      json.RawMessage   `json:"event"`
	MCPNames   []string          `json:"servers"`
	MCPCount   int               `json:"total_count"`
	MCPTotal   int               `json:"total"`
	Status     string            `json:"status"`
	Message    cliAssistant      `json:"message"`
	Result     string            `json:"result"`
	Failed     *bool             `json:"is_error"`
	Terminal   string            `json:"terminal_reason"`
	Denials    []json.RawMessage `json:"permission_denials"`
	Errors     []json.RawMessage `json:"errors"`
	ErrorsInfo []struct {
		Status int             `json:"status"`
		Code   json.RawMessage `json:"code"`
	} `json:"errors_info"`
	Usage *cliReportedUsage `json:"usage"`
	Meta  struct {
		Finish string `json:"codebuddy.ai/finishReason"`
		Turn   struct {
			Scope  string          `json:"scope"`
			Total  *cliTotal       `json:"total"`
			Stage  cliUsageStage   `json:"stage"`
			Stages []cliUsageStage `json:"stages"`
		} `json:"codebuddy.ai/turnUsage"`
	} `json:"_meta"`
}

// Keep only bounded answer text and usage. The CLI can deliver a delta, a
// cumulative assistant frame and a result for the same bytes. Never add them.
type cliStream struct {
	started  bool
	emitted  strings.Builder
	pending  string
	finish   string
	total    *cliTotal
	terminal cliReply
}

var cliToolName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,127}$`)

// CodeBuddy 2.192.0's system/init lists the assembled agent's names before
// its per-session --tools filter. Only the opening, matched, deny-by-default
// inventory is descriptive. Never use it to authorize or dispatch anything.
func (s *cliStream) checkFrame(f *cliFrame, session, model string) string {
	if f.Session != "" && f.Session != session {
		return "protocol"
	}
	if len(f.Denials) > 0 {
		return "denied"
	}
	if f.Parent != "" || len(f.Plugins)+len(f.Servers)+len(f.Unavailable) > 0 || !f.Message.textOnly() {
		return "tools"
	}
	if cliToolStop(f.Meta.Finish) || f.Meta.Turn.Stage.Source == "tool" || (f.Usage != nil && f.Usage.ServerTools.Search != 0) {
		return "tools"
	}
	for _, stage := range f.Meta.Turn.Stages {
		if stage.Source == "tool" {
			return "tools"
		}
	}
	if f.Type == "system" && f.Subtype == "init" {
		if f.Model != "" && f.Model != model {
			return "model"
		}
		if s.started || (f.Mode != "" && f.Mode != "dontAsk") {
			return "protocol"
		}
		if len(f.Tools) > 0 {
			if f.Session != session || f.Model != model || f.Mode != "dontAsk" || f.Servers == nil {
				return "tools"
			}
			for _, name := range f.Tools {
				if !cliToolName.MatchString(name) || strings.HasPrefix(strings.ToLower(name), "mcp__") {
					return "tools"
				}
			}
		}
		s.started = true
	} else if len(f.Tools) > 0 {
		return "tools"
	}
	if f.Type != "system" {
		s.started = true
	}
	return ""
}

func (s *cliStream) read(p *cliProcess, session, model string) cliReply {
	for s.pending == "" && !s.terminal.Done {
		if !p.output.Scan() {
			return cliReply{Code: "incomplete"}
		}
		var f cliFrame
		if !utf8.Valid(p.output.Bytes()) || json.Unmarshal(p.output.Bytes(), &f) != nil {
			return cliReply{Code: "protocol"}
		}
		if code := s.checkFrame(&f, session, model); code != "" {
			return cliReply{Code: code}
		}
		if f.Meta.Turn.Scope == "turn" && f.Meta.Turn.Total != nil {
			s.total = f.Meta.Turn.Total
		}
		switch f.Type {
		case "system":
			if f.Subtype == "mcp_status" && (len(f.MCPNames) != 0 || f.MCPCount != 0 || f.MCPTotal != 0 || string(f.Event) == `"server"`) {
				return cliReply{Code: "tools"}
			}
			if strings.HasPrefix(f.Subtype, "task_") || strings.HasPrefix(f.Subtype, "hook_") || f.Subtype == "compact_boundary" || f.Status == "compacting" {
				return cliReply{Code: "tools"}
			}
		case "stream_event":
			var event struct {
				Type    string       `json:"type"`
				Block   cliBlock     `json:"content_block"`
				Delta   cliBlock     `json:"delta"`
				Message cliAssistant `json:"message"`
			}
			if json.Unmarshal(f.Event, &event) != nil {
				return cliReply{Code: "protocol"}
			}
			if !event.Message.textOnly() || cliToolStop(event.Delta.Stop) {
				return cliReply{Code: "tools"}
			}
			switch event.Type {
			case "content_block_start":
				switch event.Block.Type {
				case "text":
					s.pending = event.Block.Text
				case "thinking", "redacted_thinking":
				default:
					return cliReply{Code: "tools"}
				}
			case "content_block_delta":
				switch event.Delta.Type {
				case "text_delta":
					s.pending = event.Delta.Text
				case "thinking_delta", "signature_delta":
				default:
					return cliReply{Code: "tools"}
				}
			case "message_delta":
				s.finish = event.Delta.Stop
			case "message_start", "content_block_stop", "message_stop":
			default:
				return cliReply{Code: "protocol"}
			}
		case "assistant":
			if f.Message.Stop != "" {
				s.finish = f.Message.Stop
			}
		case "result":
			if f.Session != session {
				return cliReply{Code: "protocol"}
			}
			if code := s.complete(&f); code != "" {
				return cliReply{Code: code}
			}
		case "control_request", "user":
			return cliReply{Code: "tools"}
		default:
			return cliReply{Code: "protocol"}
		}
		if len(s.pending)+s.emitted.Len() > cliBodyMax {
			return cliReply{Code: "size"}
		}
	}
	if s.pending == "" {
		return s.terminal
	}
	n := len(s.pending)
	if n > 64<<10 {
		n = 64 << 10
		for !utf8.RuneStart(s.pending[n]) {
			n--
		}
	}
	part := s.pending[:n]
	s.pending = s.pending[n:]
	s.emitted.WriteString(part)
	return cliReply{Text: part}
}

func (s *cliStream) complete(f *cliFrame) string {
	// Cancellation is encoded as subtype=success, is_error=false, terminal_reason=aborted_*.
	if f.Terminal != "" {
		return "cancelled"
	}
	if f.Subtype != "success" || f.Failed == nil || *f.Failed || len(f.Errors)+len(f.ErrorsInfo) > 0 {
		for _, e := range f.ErrorsInfo {
			code := strings.Trim(string(e.Code), `"`)
			switch {
			case e.Status == 401 || code == "12153":
				return "login"
			case code == "6004":
				return "quota"
			case code == "14018":
				return "balance"
			case e.Status == 429:
				return "rate"
			}
		}
		return "failed"
	}
	if f.Meta.Finish != "" {
		s.finish = f.Meta.Finish
	}
	switch s.finish {
	case "", "end_turn", "stop_sequence", "stop":
		s.finish = "stop"
	case "max_tokens", "length":
		s.finish = "length"
	case "content_filter":
	default:
		return "incomplete"
	}
	if f.Result == "" || !strings.HasPrefix(f.Result, s.emitted.String()) {
		return "incomplete"
	}
	s.pending = f.Result[s.emitted.Len():]
	s.terminal = cliReply{Done: true, Finish: s.finish}
	if f.Usage != nil {
		s.terminal.Usage = &f.Usage.cliUsage
	}
	if s.total != nil {
		if s.total.Usage != nil {
			s.terminal.Usage = s.total.Usage
		}
		if s.total.CreditStatus == "known" && s.total.Credits != nil && *s.total.Credits >= 0 {
			s.terminal.Credits = s.total.Credits
		}
	}
	return ""
}
