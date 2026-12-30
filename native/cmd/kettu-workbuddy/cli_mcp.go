package main

import (
	"encoding/json"
	"strconv"
	"strings"
)

// CodeBuddy SDK control transport. One in-process tools-only MCP server per
// CLI child, with no command, URL, user config, plugin or process behind it.
const cliMCPServer = "wb"
const cliMCPPrefix = "mcp__" + cliMCPServer + "__"

type cliFunction struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
	Strict      bool           `json:"strict"`
	schema      cliSchema
}

type cliMCPTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

type cliSDKConfig struct {
	Added   []string                   `json:"added"`
	Removed []string                   `json:"removed"`
	Errors  map[string]json.RawMessage `json:"errors"`
}

type cliMCPMessage struct {
	Version string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  struct {
		ProtocolVersion string          `json:"protocolVersion"`
		Name            string          `json:"name"`
		Arguments       json.RawMessage `json:"arguments"`
		Cursor          string          `json:"cursor"`
	} `json:"params"`
}

type cliSDKRequest struct {
	Subtype string          `json:"subtype"`
	Server  string          `json:"server_name"`
	Message cliMCPMessage   `json:"message"`
	Name    string          `json:"tool_name"`
	ID      string          `json:"tool_use_id"`
	Input   json.RawMessage `json:"input"`
	Agent   string          `json:"agent_id"`
	Path    string          `json:"blocked_path"`
}

type cliBridge struct {
	session                    string
	single, required           bool
	tools                      []cliMCPTool
	aliases                    map[string]*cliFunction
	byName                     map[string]*cliFunction
	initialized, ready, listed bool
	requests                   map[string]bool
	cliToolTurn
}

func newCLIBridge(session string, tools []cliFunction, single bool) *cliBridge {
	b := &cliBridge{session: session, single: single, aliases: make(map[string]*cliFunction), requests: make(map[string]bool)}
	b.byName = make(map[string]*cliFunction)
	for i := range tools {
		fn := &tools[i]
		if !cliFunctionName.MatchString(fn.Name) || b.byName[fn.Name] != nil {
			return nil
		}
		b.byName[fn.Name] = fn
		if fn.Parameters == nil {
			fn.Parameters = map[string]any{"type": "object", "properties": map[string]any{}, "additionalProperties": false}
		}
		if t, ok := fn.Parameters["type"]; ok && t != "object" {
			return nil
		}
		fn.Parameters["type"] = "object"
		if fn.Strict && fn.Parameters["additionalProperties"] == nil {
			fn.Parameters["additionalProperties"] = false
		}
		fn.schema.root = fn.Parameters
		if !fn.schema.prepare(fn.Parameters, 0) {
			return nil
		}
		// Short ASCII names avoid ambiguity after CLI name normalization.
		alias := "f" + strconv.FormatInt(int64(i), 36)
		b.aliases[alias] = fn
		b.tools = append(b.tools, cliMCPTool{alias, strings.TrimSpace(fn.Name + "\n" + fn.Description), fn.Parameters})
	}
	b.cliToolTurn.init()
	return b
}

// update_sdk_config is the official post-initialize equivalent of passing
// sdkMcpServers at initialize. Defer registration and tools/list until the
// UID, selected model and current plugin grant have all been checked.
func (p *cliProcess) registerFunctions() string {
	response, code := p.control("functions", map[string]any{"subtype": "update_sdk_config", "sdkMcpServers": []string{cliMCPServer}})
	if code == "tools" {
		return "activity"
	}
	if code != "" {
		return code
	}
	sdk := response.SDK
	if sdk == nil || len(sdk.Added) != 1 || sdk.Added[0] != cliMCPServer || len(sdk.Removed) != 0 || len(sdk.Errors) != 0 {
		return "protocol"
	}
	return ""
}

func (b *cliBridge) function(name string) *cliFunction {
	if b == nil || !strings.HasPrefix(name, cliMCPPrefix) {
		return nil
	}
	return b.aliases[name[len(cliMCPPrefix):]]
}

func (p *cliProcess) sdkReply(id string, data any) string {
	msg := map[string]any{"type": "control_response", "response": map[string]any{
		"subtype": "success", "request_id": id, "response": data}}
	if p.input.Encode(msg) != nil {
		return "protocol"
	}
	return ""
}

func (p *cliProcess) sdkRequest(f *cliFrame, active bool) string {
	b, req, id := p.bridge, f.Request, f.RequestID
	if b == nil || (f.Session != "" && f.Session != b.session) || !cliCallID.MatchString(id) || b.requests[id] ||
		f.Parent != "" || len(f.Denials) != 0 || req.Agent != "" || req.Path != "" {
		return "tools"
	}
	b.requests[id] = true
	if req.Subtype == "can_use_tool" {
		if !active || !b.listed || b.function(req.Name) == nil || !cliCallID.MatchString(req.ID) {
			return "tools"
		}
		if code := b.permission(req.ID, req.Name, req.Input); code != "" {
			return code
		}
		return p.sdkReply(id, map[string]any{"allowed": true, "tool_use_id": req.ID})
	}
	m := req.Message
	if req.Subtype != "mcp_message" || req.Server != cliMCPServer || m.Version != "2.0" {
		return "tools"
	}
	// agent-sdk's ProcessTransport.handleMcpMessageRequest returns an ID-less
	// ack for notifications. Echoing ID 0 collides with MCP initialization.
	rpc := map[string]any{"jsonrpc": "2.0", "result": map[string]any{}}
	if m.Method == "notifications/cancelled" {
		return "cancelled"
	}
	if m.Method == "notifications/initialized" {
		if !b.initialized || b.ready || len(m.ID) != 0 {
			return "protocol"
		}
		b.ready = true
	} else {
		if len(m.ID) == 0 || len(m.ID) > 256 || (m.ID[0] != '"' && (m.ID[0] < '0' || m.ID[0] > '9')) {
			return "protocol"
		}
		rpc["id"] = m.ID
		switch m.Method {
		case "initialize":
			if b.initialized {
				return "protocol"
			}
			version := m.Params.ProtocolVersion
			switch version {
			case "2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25":
			default:
				version = "2025-11-25"
			}
			rpc["result"] = map[string]any{"protocolVersion": version,
				"capabilities": map[string]any{"tools": map[string]bool{}},
				"serverInfo":   map[string]string{"name": cliMCPServer, "version": "1.0.0"}}
			b.initialized = true
		case "ping":
		case "tools/list":
			if !b.ready || m.Params.Cursor != "" {
				return "protocol"
			}
			rpc["result"] = map[string]any{"tools": b.tools}
			b.listed = true
		case "tools/call":
			if !active || !b.listed || b.aliases[m.Params.Name] == nil {
				return "tools"
			}
			if code := b.enqueue(m.Params.Name, m.Params.Arguments); code != "" {
				return code
			}
			// This pure SDK tool records a request for the caller. Acknowledge
			// only the handoff, never invent a function result. --max-turns 1
			// prevents a second inference before the caller supplies its result.
			rpc["result"] = map[string]any{"content": []map[string]string{{"type": "text", "text": "Queued for caller execution. No result yet."}}}
		default:
			return "tools"
		}
	}
	return p.sdkReply(id, map[string]any{"mcp_response": rpc})
}
