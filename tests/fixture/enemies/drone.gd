class_name Drone
extends CharacterBody2D
## Flying drone that hovers near the player and fires at them when it has
## line of sight. Paths around terrain using an A* grid built from the level's
## TileMapLayer. Drawn procedurally until it gets a sprite.

@export var bullet_scene: PackedScene
## Terrain to path around. Without it the drone flies straight at its spot.
@export var terrain: TileMapLayer

@export_group("Movement")
@export var max_speed := 110.0
## How quickly velocity turns toward the desired velocity (per second).
@export var steering := 4.0
## Where the drone prefers to sit relative to the player (x is mirrored to
## whichever side the drone is currently on).
@export var hover_offset := Vector2(70.0, -70.0)
## How often (seconds) to re-pick the hover spot and re-plan the path.
@export var replan_interval := 0.3
@export var bob_amplitude := 6.0
@export var bob_speed := 3.0

@export_group("Weapon")
@export var fire_range := 260.0
@export var fire_interval := 1.5
## Wind-up time before each shot, during which the eye glows.
@export var charge_time := 0.4
@export var bullet_speed := 170.0

const WORLD_MASK := 1
const BODY_RADIUS := 7.0
# Hover spots to try, as multipliers of hover_offset (x is mirrored per side).
const HOVER_CANDIDATES: Array[Vector2] = [
	Vector2(1.0, 1.0), Vector2(1.3, 0.5), Vector2(0.6, 1.4), Vector2(1.6, 0.2), Vector2(0.3, 1.0),
]

var target: Node2D
var _fire_timer := 1.0
var _time := 0.0
var _aim_direction := Vector2.DOWN
var _hover_spot := Vector2.ZERO  # relative to the target
var _path: PackedVector2Array = []  # global waypoints
var _replan_timer := 0.0
var _grid: AStarGrid2D


func _ready() -> void:
	if terrain:
		_build_grid()


func _physics_process(delta: float) -> void:
	_time += delta
	if not is_instance_valid(target):
		target = get_tree().get_first_node_in_group(&"player") as Node2D
		if target == null:
			return

	_move(delta)
	_update_weapon(delta)
	queue_redraw()


# --- movement ----------------------------------------------------------------

func _move(delta: float) -> void:
	_replan_timer -= delta
	if _replan_timer <= 0.0:
		_replan_timer = replan_interval
		_hover_spot = _pick_hover_spot()
		_path = _plan_path(target.global_position + _hover_spot)

	var destination := target.global_position + _hover_spot
	destination.y += sin(_time * bob_speed) * bob_amplitude

	# Follow the path until the destination is directly reachable. A clear ray is
	# not enough: it can pass through gaps the body cannot, so sweep the body.
	var next := destination
	if not _can_fly_to(destination):
		while _path.size() > 1 and global_position.distance_to(_path[0]) < 6.0:
			_path.remove_at(0)
		if not _path.is_empty():
			next = _path[0]

	var to_next := next - global_position
	# Slow down on arrival at the destination instead of overshooting; keep full speed
	# through intermediate waypoints (they are only ~16 px apart).
	var speed := max_speed if next != destination else minf(max_speed, to_next.length() * 2.5)
	var desired_velocity := to_next.normalized() * speed
	velocity = velocity.lerp(desired_velocity, clampf(steering * delta, 0.0, 1.0))
	move_and_slide()


## Picks a spot near the target that is in open air and has a clear shot,
## preferring the side the drone is already on.
func _pick_hover_spot() -> Vector2:
	var side := signf(global_position.x - target.global_position.x)
	if side == 0.0:
		side = 1.0
	var aim_point := _aim_point()
	for s in [side, -side]:
		for c in HOVER_CANDIDATES:
			var offset := Vector2(hover_offset.x * c.x * s, hover_offset.y * c.y)
			var spot := target.global_position + offset
			if _is_open(spot) and _has_line_of_sight(aim_point, spot):
				return offset
	return Vector2(0.0, hover_offset.y)


func _build_grid() -> void:
	_grid = AStarGrid2D.new()
	_grid.region = terrain.get_used_rect().grow(1)
	_grid.cell_size = terrain.tile_set.tile_size
	_grid.diagonal_mode = AStarGrid2D.DIAGONAL_MODE_ONLY_IF_NO_OBSTACLES
	_grid.update()
	for cell in terrain.get_used_cells():
		if terrain.get_cell_tile_data(cell).get_collision_polygons_count(0) > 0:
			_grid.set_point_solid(cell)


func _plan_path(destination: Vector2) -> PackedVector2Array:
	if _grid == null:
		return [destination]
	var from := terrain.local_to_map(terrain.to_local(global_position))
	var to := terrain.local_to_map(terrain.to_local(destination))
	if not _grid.is_in_boundsv(from) or not _grid.is_in_boundsv(to):
		return [destination]
	# Tile collision hugs the art, so the drone can be partly inside a cell the grid
	# marks solid (e.g. an edge tile's empty corner). A* finds no path from a solid
	# cell, so start from the nearest open neighbour and fly to it first.
	var skip := 1
	if _grid.is_point_solid(from):
		from = _nearest_open_cell(from)
		skip = 0
	var cells := _grid.get_id_path(from, to, true)
	var path := PackedVector2Array()
	for cell in cells.slice(skip):
		path.append(terrain.to_global(terrain.map_to_local(cell)))
	path.append(destination)
	return path


## The open grid cell next to `cell` whose centre is closest to the drone, or `cell`.
func _nearest_open_cell(cell: Vector2i) -> Vector2i:
	var best := cell
	var best_distance := INF
	for dy in [-1, 0, 1]:
		for dx in [-1, 0, 1]:
			var c := cell + Vector2i(dx, dy)
			if c == cell or not _grid.is_in_boundsv(c) or _grid.is_point_solid(c):
				continue
			var d := global_position.distance_squared_to(terrain.to_global(terrain.map_to_local(c)))
			if d < best_distance:
				best = c
				best_distance = d
	return best


## Whether the drone's body can move in a straight line to `point` without hitting terrain.
func _can_fly_to(point: Vector2) -> bool:
	var query := PhysicsShapeQueryParameters2D.new()
	var shape := CircleShape2D.new()
	shape.radius = BODY_RADIUS
	query.shape = shape
	query.transform = Transform2D(0.0, global_position)
	query.motion = point - global_position
	query.collision_mask = WORLD_MASK
	return get_world_2d().direct_space_state.cast_motion(query)[0] >= 1.0


func _is_open(point: Vector2) -> bool:
	var query := PhysicsShapeQueryParameters2D.new()
	var shape := CircleShape2D.new()
	shape.radius = BODY_RADIUS + 4.0
	query.shape = shape
	query.transform = Transform2D(0.0, point)
	query.collision_mask = WORLD_MASK
	return get_world_2d().direct_space_state.intersect_shape(query, 1).is_empty()


# --- weapon ------------------------------------------------------------------

func _update_weapon(delta: float) -> void:
	var aim_point := _aim_point()
	_aim_direction = global_position.direction_to(aim_point)

	if global_position.distance_to(aim_point) > fire_range or not _has_line_of_sight(aim_point):
		# Hold the charge just short of firing so the shot is telegraphed.
		_fire_timer = maxf(_fire_timer, charge_time)
		return

	_fire_timer -= delta
	if _fire_timer <= 0.0:
		_fire()
		_fire_timer = fire_interval


func _fire() -> void:
	if bullet_scene == null:
		return
	var bullet := bullet_scene.instantiate() as Bullet
	bullet.velocity = _aim_direction * bullet_speed
	get_parent().add_child(bullet)
	bullet.global_position = global_position + _aim_direction * (BODY_RADIUS + 2.0)


func _aim_point() -> Vector2:
	# Aim at the player's chest rather than their feet (the origin).
	return target.global_position + Vector2(0.0, -14.0)


func _has_line_of_sight(point: Vector2, from := global_position) -> bool:
	var query := PhysicsRayQueryParameters2D.create(from, point, WORLD_MASK)
	return get_world_2d().direct_space_state.intersect_ray(query).is_empty()


func _is_charging() -> bool:
	return _fire_timer <= charge_time


# --- drawing -----------------------------------------------------------------

func _draw() -> void:
	# Rotors
	var rotor_y := -BODY_RADIUS - 2.0
	var spin := absf(sin(_time * 40.0)) * 5.0 + 1.0
	for x in [-6.0, 6.0]:
		draw_line(Vector2(x, -BODY_RADIUS + 1.0), Vector2(x, rotor_y), Color(0.55, 0.6, 0.65), 1.0)
		draw_line(Vector2(x - spin, rotor_y), Vector2(x + spin, rotor_y), Color(0.8, 0.85, 0.9), 1.0)
	# Body
	draw_circle(Vector2.ZERO, BODY_RADIUS, Color(0.2, 0.22, 0.28))
	draw_arc(Vector2.ZERO, BODY_RADIUS, 0.0, TAU, 20, Color(0.55, 0.6, 0.65), 1.0)
	# Eye, tracking the target and glowing while charging a shot
	var eye_color := Color(1.0, 0.25, 0.2) if _is_charging() else Color(0.55, 0.1, 0.1)
	var eye_pos := _aim_direction * 3.0
	if _is_charging():
		draw_circle(eye_pos, 4.0, Color(1.0, 0.3, 0.2, 0.35))
	draw_circle(eye_pos, 2.5, eye_color)
