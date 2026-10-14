@tool
extends RefCounted
## `project.*` commands: read-only views of ProjectSettings.

const Common := preload("res://addons/agent_bridge/commands/common.gd")


static func run(command: String, _args: Dictionary) -> Dictionary:
	match command:
		"info":
			return _info()
		"inputs":
			return _inputs()
		"layers":
			return _layers()
	return Common.err("unknown-command", "project %s" % command)


static func _info() -> Dictionary:
	var autoloads := []
	for p in ProjectSettings.get_property_list():
		var name: String = p.name
		if name.begins_with("autoload/"):
			autoloads.append({"name": name.trim_prefix("autoload/"), "path": str(ProjectSettings.get_setting(name))})
	var plugins := []
	for path in ProjectSettings.get_setting("editor_plugins/enabled", PackedStringArray()):
		plugins.append(path)
	return Common.ok({
		"name": str(ProjectSettings.get_setting("application/config/name", "")),
		"main_scene": str(ProjectSettings.get_setting("application/run/main_scene", "")),
		"godot": Engine.get_version_info().string,
		"renderer": str(ProjectSettings.get_setting("rendering/renderer/rendering_method", "")),
		"autoloads": autoloads,
		"plugins": plugins,
	})


static func _inputs() -> Dictionary:
	var actions := []
	for p in ProjectSettings.get_property_list():
		var key: String = p.name
		if not key.begins_with("input/"):
			continue
		var action := key.trim_prefix("input/")
		# Built-in ui_* actions are only listed when the project overrides them.
		var setting: Dictionary = ProjectSettings.get_setting(key, {})
		if action.begins_with("ui_") and _same_events(setting, ProjectSettings.property_get_revert(key)):
			continue
		var events := []
		for ev in setting.get("events", []):
			events.append(_describe_event(ev))
		actions.append({"action": action, "deadzone": float(setting.get("deadzone", 0.5)), "events": events})
	return Common.ok(actions)


static func _describe_event(ev: InputEvent) -> String:
	if ev is InputEventKey:
		var code: int = ev.get_physical_keycode_with_modifiers() if ev.physical_keycode != KEY_NONE else ev.get_keycode_with_modifiers()
		if ev.physical_keycode == KEY_NONE and ev.keycode == KEY_NONE:
			code = ev.get_key_label_with_modifiers()
		return "Key %s" % OS.get_keycode_string(code)
	if ev is InputEventJoypadButton:
		return "Joy Button %d" % ev.button_index
	if ev is InputEventJoypadMotion:
		return "Joy Axis %d%s" % [ev.axis, "-" if ev.axis_value < 0 else "+"]
	if ev is InputEventMouseButton:
		return "Mouse Button %d" % ev.button_index
	return ev.as_text()


static func _layers() -> Dictionary:
	var layers := []
	for n in range(1, 33):
		var name := str(ProjectSettings.get_setting("layer_names/2d_physics/layer_%d" % n, ""))
		if not name.is_empty():
			layers.append({"layer": n, "name": name, "bit": 1 << (n - 1)})
	return Common.ok(layers)


static func _same_events(a: Variant, b: Variant) -> bool:
	if not (a is Dictionary and b is Dictionary):
		return false
	var ea: Array = a.get("events", [])
	var eb: Array = b.get("events", [])
	if ea.size() != eb.size():
		return false
	for i in ea.size():
		if _describe_event(ea[i]) != _describe_event(eb[i]):
			return false
	return true
