@tool
extends RefCounted
## Routes a request {"command": "<group>.<command>", "args": {...}} to its command
## script and returns {"ok": true, "result": ...} or {"ok": false, "error": {...}}.
## Independent of the transport, so a persistent server could reuse it.

const Common := preload("res://addons/agent_bridge/commands/common.gd")
const GROUPS := {
	"project": preload("res://addons/agent_bridge/commands/project.gd"),
	"scene": preload("res://addons/agent_bridge/commands/scene.gd"),
	"sprite": preload("res://addons/agent_bridge/commands/sprite.gd"),
	"tileset": preload("res://addons/agent_bridge/commands/tileset.gd"),
	"tilemap": preload("res://addons/agent_bridge/commands/tilemap.gd"),
	"check": preload("res://addons/agent_bridge/commands/check.gd"),
}


static func handle(request: Variant) -> Dictionary:
	if not request is Dictionary or not request.get("command") is String:
		return Common.err("bad-request", "request must be {\"command\": \"<group>.<command>\", \"args\": {...}}")
	var parts: PackedStringArray = request.command.split(".", true, 1)
	if parts.size() != 2 or not GROUPS.has(parts[0]):
		return Common.err("unknown-command", str(request.command))
	var args: Variant = request.get("args", {})
	if not args is Dictionary:
		return Common.err("bad-request", "args must be an object")
	var response: Variant = GROUPS[parts[0]].run(parts[1], args)
	if not response is Dictionary:
		# A runtime error inside a command aborts it and yields null.
		return Common.err("internal", "%s failed; see Godot output" % request.command)
	return response
