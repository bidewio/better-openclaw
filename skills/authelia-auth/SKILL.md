---
name: authelia-auth
description: "Protect stack apps with Authelia single sign-on and 2FA via reverse-proxy forward auth."
metadata:
  openclaw:
    emoji: "🔐"
---

# Authelia: SSO and 2FA

Authelia is the stack's authentication portal at `{{AUTHELIA_PORTAL_URL}}`. The reverse
proxy asks Authelia whether each request is allowed before forwarding it.

## Protect an app

Caddy:

```
app.example.com {
	forward_auth authelia:9091 {
		uri /api/authz/forward-auth
		copy_headers Remote-User Remote-Groups Remote-Email Remote-Name
	}
	reverse_proxy app:8080
}
```

Traefik (middleware label):

```
traefik.http.middlewares.authelia.forwardauth.address=http://authelia:9091/api/authz/forward-auth
traefik.http.middlewares.authelia.forwardauth.trustForwardHeader=true
```

## Access rules (configuration.yml)

```yaml
access_control:
  default_policy: deny
  rules:
    - domain: "grafana.example.com"
      policy: two_factor
    - domain: "status.example.com"
      policy: bypass
```

## Health

```bash
curl -s http://authelia:9091/api/health
```

## Tips
- Keep `default_policy: deny` and open apps one by one.
- Changing access rules requires restarting Authelia.
