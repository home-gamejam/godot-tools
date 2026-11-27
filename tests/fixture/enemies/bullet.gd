class_name Bullet
extends Node2D
## Enemy projectile. Damages anything with take_damage() and disappears on
## hitting the world or after its lifetime runs out.
##
## Uses a direct shape query rather than Area2D signals: Area2D doesn't report
## TileMapLayer collisions, so bullets would fly through walls.

@export var damage := 1
@export var knockback := 140.0
@export var lifetime := 3.0
@export var radius := 2.5
## World + player.
@export_flags_2d_physics var collision_mask := 3

var velocity := Vector2.ZERO

var _query := PhysicsShapeQueryParameters2D.new()


func _ready() -> void:
	var shape := CircleShape2D.new()
	shape.radius = radius
	_query.shape = shape
	_query.collision_mask = collision_mask


func _physics_process(delta: float) -> void:
	position += velocity * delta
	lifetime -= delta
	if lifetime <= 0.0:
		queue_free()
		return

	_query.transform = global_transform
	var hits := get_world_2d().direct_space_state.intersect_shape(_query, 1)
	if not hits.is_empty():
		_hit(hits[0].collider)


func _hit(body: Object) -> void:
	if body.has_method(&"take_damage"):
		var push := velocity.normalized() * knockback + Vector2.UP * knockback * 0.5
		body.take_damage(damage, push)
	queue_free()


func _draw() -> void:
	draw_circle(Vector2.ZERO, radius + 1.0, Color(1.0, 0.35, 0.2, 0.35))
	draw_circle(Vector2.ZERO, radius - 0.5, Color(1.0, 0.85, 0.5))
