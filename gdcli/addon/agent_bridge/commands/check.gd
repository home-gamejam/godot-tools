@tool
extends RefCounted
## `check.*` commands: compile GDScript files in the editor, where the project's
## autoload names and global classes are registered, and collect their errors.

const Common := preload("res://addons/agent_bridge/commands/common.gd")


## Records each script error Godot reports while it is attached.
class ErrorLog extends Logger:
	var errors: Array = []
	var _mutex := Mutex.new()

	func _log_error(_function: String, file: String, line: int, code: String, rationale: String,
			_editor_notify: bool, error_type: int, _backtraces: Array[ScriptBacktrace]) -> void:
		if error_type != ERROR_TYPE_SCRIPT or not file.begins_with("res://"):
			return
		var message := rationale if code.is_empty() else code
		_mutex.lock()
		errors.append({"path": file, "line": line, "message": message})
		_mutex.unlock()

	func _log_message(_message: String, _error: bool) -> void:
		pass


static func run(command: String, args: Dictionary) -> Dictionary:
	match command:
		"scripts":
			return _scripts(args)
	return Common.err("unknown-command", "check %s" % command)


## args.paths: res:// paths of .gd files. Each is compiled from its source on disk,
## apart from any cached copy, so the editor's state doesn't hide or add errors.
static func _scripts(args: Dictionary) -> Dictionary:
	var paths: Variant = args.get("paths")
	if not paths is Array:
		return Common.err("bad-request", "paths must be an array")
	var log := ErrorLog.new()
	OS.add_logger(log)
	for path in paths:
		var before := log.errors.size()
		var script := GDScript.new()
		script.source_code = FileAccess.get_file_as_string(str(path))
		# The path without taking over the cache entry: the editor may hold this script.
		script.set_path_cache(str(path))
		var error := script.reload()
		if error != OK and log.errors.size() == before:
			log.errors.append({"path": str(path), "line": 0, "message": "compile failed: %s" % error_string(error)})
	OS.remove_logger(log)
	return Common.ok({"errors": log.errors})
