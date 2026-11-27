extends SceneTree
## gdcli runtime runner (`gdcli run` / `gdcli shot`). A `-s` SceneTree script, not an
## editor plugin: it runs a scene with scripted input, samples values, evaluates
## expressions and saves requested frames. It never saves resources or scenes.
##
##   headless: godot --headless --fixed-fps 60 --path <project> -s res://addons/agent_bridge/runtime_runner.gd
##   rendered: godot --rendering-driver opengl3 --audio-driver Dummy --fixed-fps 60 --path <project> -s ...
##
## Reads the request JSON from GDCLI_REQUEST and writes {"ok", "result"|"error"} to
## GDCLI_RESPONSE, the same transport as the editor bridge (plugin.gd). Prints
## `gdcli-runner bridge_version=<n>` first and stamps the response with it.
##
## Frame f is the f-th physics step after the scene enters the tree. Inputs for f are
## applied before the step; samples, evals, stop_when and shots observe the state after it.
## Expressions (eval, stop_when) run with the scene root as base instance; scene nodes
## whose names are valid identifiers are also bound as variables (shallowest wins), so
## `Player.health < 5` works.

const Common := preload("res://addons/agent_bridge/commands/common.gd")
const Version := preload("res://addons/agent_bridge/version.gd")

const MISSING := "<missing>"

var _scene: Node
var _bound_names := PackedStringArray()
var _bound_nodes: Array = []


func _initialize() -> void:
	# First line of output, so the CLI can tell a stale runner even when it writes no response.
	print("gdcli-runner bridge_version=%d" % Version.BRIDGE_VERSION)
	_main.call_deferred()


func _main() -> void:
	var response: Dictionary
	var request: Variant = JSON.parse_string(FileAccess.get_file_as_string(OS.get_environment("GDCLI_REQUEST")))
	if not request is Dictionary:
		response = Common.err("bad-request", "cannot read request %s" % OS.get_environment("GDCLI_REQUEST"))
	else:
		response = await _run(request)
	response.bridge_version = Version.BRIDGE_VERSION
	_release_all(request.get("inputs", []) if request is Dictionary else [])
	var out := FileAccess.open(OS.get_environment("GDCLI_RESPONSE"), FileAccess.WRITE)
	if out == null:
		push_error("gdcli: cannot write response: %s" % error_string(FileAccess.get_open_error()))
	else:
		out.store_string(JSON.stringify(response))
		out.close()
	if _scene:
		_scene.free()
	quit()


func _run(req: Dictionary) -> Dictionary:
	var scene_path := Common.res_path(str(req.get("scene", "")))
	if not scene_path.ends_with(".tscn") and not scene_path.ends_with(".scn") or not ResourceLoader.exists(scene_path):
		return Common.err("unknown-scene", "no such scene: %s" % scene_path)
	var frames := int(req.get("frames", 60))
	var every := int(req.get("every", 0))
	var inputs: Array = req.get("inputs", [])
	var watch: Array = req.get("watch", [])
	var evals: Array = req.get("eval", [])
	var shots: Array = req.get("shots", []).map(func(f): return int(f))
	var out_dir := str(req.get("out_dir", ""))
	var rendered := not shots.is_empty() and DisplayServer.get_name() != "headless"

	for i in inputs:
		if not InputMap.has_action(str(i.get("action", ""))):
			return Common.err("unknown-action", "%s is not an input action (see gdcli project inputs)" % i.get("action"))
	if not shots.is_empty():
		if DisplayServer.get_name() == "headless":
			return Common.err("no-renderer", "screenshots need rendered mode (no --headless)")
		if DirAccess.make_dir_recursive_absolute(out_dir) != OK:
			return Common.err("bad-out-dir", "cannot create %s" % out_dir)

	var stop_when: Expression = null
	var stop_text := str(req.get("stop_when", ""))

	var packed: Variant = load(scene_path)
	if not packed is PackedScene:
		return Common.err("unknown-scene", "%s is not a scene" % scene_path)
	debug_collisions_hint = bool(req.get("debug_collisions", false))
	_scene = packed.instantiate()
	root.add_child(_scene)
	_bind_names()

	if not stop_text.is_empty():
		stop_when = Expression.new()
		if stop_when.parse(stop_text, _bound_names) != OK:
			return Common.err("bad-expression", "stop_when: %s" % stop_when.get_error_text())

	var samples: Array = []
	var eval_results: Array = []
	var shot_results: Array = []
	var stopped_by := "frames"
	var frames_run := 0
	for f in frames:
		_apply_inputs(inputs, f)
		await physics_frame
		await process_frame
		frames_run = f + 1
		for e in evals:
			if int(e.get("frame", -1)) == f:
				eval_results.append(_eval(f, str(e.get("expr", ""))))
		var stop := false
		if stop_when:
			var v: Variant = stop_when.execute(_bound_nodes, _scene, false)
			stop = not stop_when.has_execute_failed() and bool(v)
		var last := stop or f == frames - 1
		if not watch.is_empty() and (f == 0 or last or (every > 0 and f % every == 0)):
			samples.append({"frame": f, "values": _sample(watch)})
		if rendered and (f in shots or (stop and not shots.is_empty())):
			await RenderingServer.frame_post_draw
			var path := out_dir.path_join("frame-%05d.png" % f)
			var saved := root.get_texture().get_image().save_png(path)
			if saved != OK:
				return Common.err("shot-failed", "cannot save %s: %s" % [path, error_string(saved)])
			shot_results.append({"frame": f, "path": path})
		if stop:
			stopped_by = "stop_when"
			break
	for e in evals:
		if int(e.get("frame", -1)) >= frames_run:
			eval_results.append({"frame": int(e.frame), "expr": str(e.get("expr", "")), "error": "not reached (ran %d frames)" % frames_run})
	return Common.ok({
		"frames_run": frames_run,
		"stopped_by": stopped_by,
		"samples": samples,
		"evals": eval_results,
		"shots": shot_results,
	})


## Press every action whose range covers `f`; release those whose range ended at f-1.
func _apply_inputs(inputs: Array, f: int) -> void:
	for i in inputs:
		var from := int(i.get("from", 0))
		var to := int(i.get("to", from))
		if f >= from and f <= to:
			Input.action_press(str(i.action))
		elif f == to + 1 and not _covered(inputs, str(i.action), f):
			Input.action_release(str(i.action))


func _covered(inputs: Array, action: String, f: int) -> bool:
	for i in inputs:
		if str(i.action) == action and f >= int(i.get("from", 0)) and f <= int(i.get("to", i.get("from", 0))):
			return true
	return false


func _release_all(inputs: Array) -> void:
	for i in inputs:
		if i is Dictionary and InputMap.has_action(str(i.get("action", ""))):
			Input.action_release(str(i.action))


## Binds scene nodes with identifier-like names as expression variables, shallowest first.
func _bind_names() -> void:
	var queue: Array[Node] = [_scene]
	while not queue.is_empty():
		var node: Node = queue.pop_front()
		for child in node.get_children():
			var n := str(child.name)
			if n.is_valid_ascii_identifier() and not n in _bound_names:
				_bound_names.append(n)
				_bound_nodes.append(child)
			queue.append(child)


func _eval(f: int, text: String) -> Dictionary:
	var entry := {"frame": f, "expr": text}
	var e := Expression.new()
	if e.parse(text, _bound_names) != OK:
		entry.error = "parse: %s" % e.get_error_text()
		return entry
	var v: Variant = e.execute(_bound_nodes, _scene, false)
	if e.has_execute_failed():
		entry.error = "execute: %s" % e.get_error_text()
	else:
		entry.value = Common.fmt(v)
	return entry


## `<NodePath>:<property>[:<sub>...]` relative to the scene root; `<missing>` if absent.
func _sample(watch: Array) -> Dictionary:
	var values := {}
	for w in watch:
		var spec := str(w)
		var colon := spec.find(":")
		var value := MISSING
		if colon > 0:
			var node := _scene.get_node_or_null(NodePath(spec.substr(0, colon)))
			var prop := spec.substr(colon + 1)
			if node and not Common.find_property(node, prop.get_slice(":", 0)).is_empty():
				var v: Variant = node.get_indexed(NodePath(prop))
				if v != null or prop.find(":") < 0:
					value = Common.fmt(v, node)
		elif colon < 0:
			var node := _scene.get_node_or_null(NodePath(spec))
			if node:
				value = Common.fmt(node)
		values[spec] = value
	return values
