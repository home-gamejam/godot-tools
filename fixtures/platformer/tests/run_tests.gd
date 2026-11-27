extends SceneTree
## Headless gameplay tests. Run from the project root:
##   godot --headless --fixed-fps 60 -s tests/run_tests.gd
## Exits non-zero if any test fails.

const LEVEL := preload("res://level1.tscn")
const BULLET := preload("res://enemies/bullet.tscn")
const FLOOR_Y := 217.0  # top of the arena floor in level1 (art edge: 1 px below the tile midline)

var _failures: Array[String] = []
var _current := ""


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
	for test in [
		"test_player_lands_on_floor",
		"test_player_runs",
		"test_player_jumps",
		"test_player_animations",
		"test_drone_shoots_player",
		"test_drone_paths_across_level",
		"test_bullet_stops_at_wall",
	]:
		_current = test
		var level := LEVEL.instantiate()
		root.add_child(level)
		await call(test, level)
		_release_inputs()
		level.free()
		await process_frame
		print(("FAIL " if _failures.any(func(f): return f.begins_with(test)) else "ok   ") + test)

	for f in _failures:
		printerr(f)
	print("%d failure(s)" % _failures.size())
	quit(1 if _failures.size() > 0 else 0)


# --- tests -------------------------------------------------------------------

func test_player_lands_on_floor(level: Node) -> void:
	var player: Player = level.get_node("Player")
	_remove_drone(level)
	await _frames(90)
	_check(player.is_on_floor(), "player should be on the floor")
	_check(absf(player.global_position.y - FLOOR_Y) < 1.0,
		"player should stand at y=%s, got %s" % [FLOOR_Y, player.global_position.y])


func test_player_runs(level: Node) -> void:
	var player: Player = level.get_node("Player")
	_remove_drone(level)
	await _frames(90)
	var start_x := player.global_position.x
	Input.action_press("move_right")
	await _frames(30)
	# Half a second at walk speed, minus the acceleration ramp.
	_check(player.global_position.x - start_x > player.walk_speed * 0.4, "player should move right")
	Input.action_release("move_right")
	Input.action_press("move_left")
	await _frames(60)
	_check(player.global_position.x < start_x, "player should run back left")


func test_player_jumps(level: Node) -> void:
	var player: Player = level.get_node("Player")
	_remove_drone(level)
	await _frames(90)
	Input.action_press("jump")
	var peak := FLOOR_Y
	for i in 20:
		await physics_frame
		peak = minf(peak, player.global_position.y)
	_check(FLOOR_Y - peak > 80.0, "player should be airborne after jumping")
	Input.action_release("jump")
	await _frames(90)
	_check(player.is_on_floor(), "player should land again")


func test_player_animations(level: Node) -> void:
	var player: Player = level.get_node("Player")
	var sprite: AnimatedSprite2D = player.get_node("AnimatedSprite2D")
	_remove_drone(level)
	# Frame counts and timing must match the tags in assets/blue.aseprite.
	var frames := sprite.sprite_frames
	for expected in [["idle", 2, 10.0], ["walk", 4, 5.0], ["run", 4, 10.0]]:
		_check(frames.get_frame_count(expected[0]) == expected[1] and frames.get_animation_speed(expected[0]) == expected[2],
			"%s should have %d frames at %s fps" % expected)
	await _frames(90)
	_check(sprite.animation == &"idle", "standing still should play idle, got %s" % sprite.animation)
	Input.action_press("move_right")
	await _frames(30)
	_check(sprite.animation == &"walk", "moving without run should play walk, got %s" % sprite.animation)
	_check(absf(player.velocity.x - player.walk_speed) < 1.0,
		"walking should settle at walk_speed, got %s" % player.velocity.x)
	Input.action_press("run")
	await _frames(30)
	_check(sprite.animation == &"run", "holding run should play run, got %s" % sprite.animation)
	_check(absf(player.velocity.x - player.run_speed) < 1.0,
		"running should settle at run_speed, got %s" % player.velocity.x)
	_check(not sprite.flip_h, "moving right should face right")
	Input.action_press("jump")
	await _frames(5)
	_check(sprite.animation == &"jump", "airborne should play jump, got %s" % sprite.animation)


func test_drone_shoots_player(level: Node) -> void:
	var player: Player = level.get_node("Player")
	var drone: Drone = level.get_node("Drone")
	var start := drone.global_position.distance_to(player.global_position)
	for i in 600:
		await physics_frame
		if player.health < player.max_health:
			break
	_check(drone.global_position.distance_to(player.global_position) < start,
		"drone should close in on the player")
	_check(player.health < player.max_health, "drone should hit the player within 10s")


func test_drone_paths_across_level(level: Node) -> void:
	var player: Player = level.get_node("Player")
	var drone: Drone = level.get_node("Drone")
	# Far corner: platforms and the floating chunk sit between drone and player.
	drone.global_position = Vector2(600, -140)
	for i in 1200:
		await physics_frame
		if player.health < player.max_health:
			break
	_check(player.health < player.max_health, "drone should reach and hit the player within 20s")


func test_bullet_stops_at_wall(level: Node) -> void:
	_remove_drone(level)
	var bullet: Bullet = BULLET.instantiate()
	bullet.velocity = Vector2(0, 200)
	bullet.position = Vector2(-200, 150)
	level.add_child(bullet)
	await _frames(60)
	_check(not is_instance_valid(bullet), "bullet should be freed when it hits the floor")


# --- helpers -----------------------------------------------------------------

func _frames(n: int) -> void:
	for i in n:
		await physics_frame


func _remove_drone(level: Node) -> void:
	level.get_node("Drone").free()


func _release_inputs() -> void:
	for action in ["move_left", "move_right", "jump", "run"]:
		Input.action_release(action)


func _check(condition: bool, message: String) -> void:
	if not condition:
		_failures.append("%s: %s" % [_current, message])
