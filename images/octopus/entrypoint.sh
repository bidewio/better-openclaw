#!/bin/sh
# A fresh volume has an empty Home: stay up so the operator can run setup inside
# the container. Once the Home has content, Octopus replaces this shell (exec):
# it is tini's direct child, gets SIGTERM on `docker stop`, and its exit status
# reaches Docker so the restart policy applies.
HOME_DIR="${OCTOPUS_HOME:-$HOME/.octopus}"
if [ -n "$(ls -A "$HOME_DIR" 2>/dev/null)" ]; then
  exec octopus --home "$HOME_DIR" up --foreground
fi
echo "Octopus has no Home yet. Set it up with:"
echo "  docker compose exec <service> octopus setup --home $HOME_DIR --no-start"
echo "then restart the container."
exec sleep infinity
