extends Node
## Run-wide counters, reachable from any script as `Stats`.

var hits_taken := 0


func record_hit() -> void:
	hits_taken += 1
