#!/bin/sh
# Run the Octopus runtime. If it cannot start (usually: the Home has not been
# set up yet), stay up so the operator can run setup inside the container.
HOME_DIR="${OCTOPUS_HOME:-$HOME/.octopus}"
octopus --home "$HOME_DIR" up --foreground && exit 0
echo "Octopus did not start. If this is the first run, set up the Home:"
echo "  docker compose exec octopus octopus setup --home $HOME_DIR --no-start"
echo "then restart the container."
exec sleep infinity
