---
name: mosquitto-mqtt
description: "Publish and subscribe to MQTT topics on the stack's Mosquitto broker at {{MOSQUITTO_HOST}}:{{MOSQUITTO_PORT}}."
metadata:
  openclaw:
    emoji: "🦟"
---

# Mosquitto: MQTT Broker

The MQTT broker listens on `{{MOSQUITTO_HOST}}:{{MOSQUITTO_PORT}}` (WebSockets on 9001).

## Publish and subscribe

```bash
# Subscribe to everything under home/ (prints topic and payload)
mosquitto_sub -h {{MOSQUITTO_HOST}} -p {{MOSQUITTO_PORT}} -t 'home/#' -v

# Publish a retained JSON message
mosquitto_pub -h {{MOSQUITTO_HOST}} -p {{MOSQUITTO_PORT}} -t home/livingroom/lamp/set -r -m '{"state": "on"}'
```

Add `-u "$MQTT_USER" -P "$MQTT_PASSWORD"` when the broker requires authentication. The clients
are in the `mosquitto` container: `docker compose exec mosquitto mosquitto_sub ...`.

## Topic conventions
- `<area>/<device>/<property>` for state, `.../set` for commands.
- `+` matches one level, `#` matches the rest.

## Tips
- Use QoS 1 (`-q 1`) for commands that must arrive.
- Retained messages persist until replaced; clear one with `-r -n`.
