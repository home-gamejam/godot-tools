@tool
extends EditorPlugin
## gdctl editor bridge. Inert unless GDCTL_REQUEST is set: the plugin is enabled for
## everyone who opens the editor, so normal use must run nothing and write nothing.
##
## With GDCTL_REQUEST (and GDCTL_RESPONSE) set, by `tools/gdctl/gdctl`: wait for the
## editor filesystem scan, run the request, write the response JSON, quit.

const Dispatcher := preload("res://addons/agent_bridge/dispatcher.gd")


func _enter_tree() -> void:
	if OS.get_environment("GDCTL_REQUEST").is_empty():
		return
	_serve.call_deferred()


func _serve() -> void:
	var fs := EditorInterface.get_resource_filesystem()
	# Let the startup scan begin, then wait for it to finish.
	for i in 2:
		await get_tree().process_frame
	while fs.is_scanning():
		await get_tree().process_frame
	var response := _handle_file(OS.get_environment("GDCTL_REQUEST"))
	var out := FileAccess.open(OS.get_environment("GDCTL_RESPONSE"), FileAccess.WRITE)
	if out == null:
		push_error("gdctl: cannot write response: %s" % error_string(FileAccess.get_open_error()))
	else:
		out.store_string(JSON.stringify(response))
		out.close()
	get_tree().quit()


func _handle_file(path: String) -> Dictionary:
	var text := FileAccess.get_file_as_string(path)
	if text.is_empty():
		return {"ok": false, "error": {"code": "bad-request", "message": "cannot read request %s" % path}}
	return Dispatcher.handle(JSON.parse_string(text))
