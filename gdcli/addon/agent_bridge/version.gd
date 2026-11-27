@tool
extends RefCounted
## The CLI-to-addon protocol version. gdcli's bridge.ts holds the same integer and refuses
## a response that carries another (`addon-outdated`). Bump both whenever a request or
## response shape changes, or the addon changes in a way a project must pick up.

const BRIDGE_VERSION := 1
