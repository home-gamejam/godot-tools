class_name Player
extends CharacterBody2D
## Side-scrolling player: run, jump (with coyote time, jump buffering and
## variable height), take damage with knockback, and respawn on death.

signal health_changed(current: int, max_health: int)
signal died

@export_group("Movement")
@export var walk_speed := 80.0
@export var run_speed := 140.0
@export var acceleration := 1200.0
@export var friction := 1400.0
@export var air_control := 0.6

@export_group("Jump")
@export var jump_velocity := -400.0
@export var gravity := 900.0
@export var max_fall_speed := 500.0
## Multiplier applied to upward velocity when jump is released early.
@export var jump_cut := 0.45
@export var coyote_time := 0.1
@export var jump_buffer_time := 0.12

@export_group("Health")
@export var max_health := 5
@export var invulnerable_time := 1.0

var health: int
var _coyote_timer := 0.0
var _jump_buffer_timer := 0.0
var _invulnerable_timer := 0.0
var _spawn_position: Vector2

@onready var _sprite: AnimatedSprite2D = $AnimatedSprite2D


func _ready() -> void:
	health = max_health
	_spawn_position = global_position


func _physics_process(delta: float) -> void:
	var direction := Input.get_axis("move_left", "move_right")
	var speed := run_speed if Input.is_action_pressed("run") else walk_speed

	if is_on_floor():
		_coyote_timer = coyote_time
	else:
		_coyote_timer -= delta
		velocity.y = minf(velocity.y + gravity * delta, max_fall_speed)

	if Input.is_action_just_pressed("jump"):
		_jump_buffer_timer = jump_buffer_time
	else:
		_jump_buffer_timer -= delta

	if _jump_buffer_timer > 0.0 and _coyote_timer > 0.0:
		velocity.y = jump_velocity
		_jump_buffer_timer = 0.0
		_coyote_timer = 0.0

	if Input.is_action_just_released("jump") and velocity.y < 0.0:
		velocity.y *= jump_cut

	var rate := acceleration if direction != 0.0 else friction
	if not is_on_floor():
		rate *= air_control
	velocity.x = move_toward(velocity.x, direction * speed, rate * delta)

	move_and_slide()
	_update_invulnerability(delta)
	_update_animation(direction)


func take_damage(amount: int, knockback := Vector2.ZERO) -> void:
	if _invulnerable_timer > 0.0 or health <= 0:
		return
	health = maxi(health - amount, 0)
	velocity += knockback
	_invulnerable_timer = invulnerable_time
	health_changed.emit(health, max_health)
	if health == 0:
		_die()


func is_invulnerable() -> bool:
	return _invulnerable_timer > 0.0


func _die() -> void:
	died.emit()
	global_position = _spawn_position
	velocity = Vector2.ZERO
	health = max_health
	health_changed.emit(health, max_health)


func _update_invulnerability(delta: float) -> void:
	_invulnerable_timer = maxf(_invulnerable_timer - delta, 0.0)
	# Blink while invulnerable.
	_sprite.visible = _invulnerable_timer <= 0.0 or fmod(_invulnerable_timer, 0.15) > 0.05


func _update_animation(direction: float) -> void:
	if direction != 0.0:
		_sprite.flip_h = direction < 0.0
	if not is_on_floor():
		_sprite.play(&"jump")
	elif absf(velocity.x) > walk_speed + 1.0:
		_sprite.play(&"run")
	elif absf(velocity.x) > 5.0:
		_sprite.play(&"walk")
	else:
		_sprite.play(&"idle")
