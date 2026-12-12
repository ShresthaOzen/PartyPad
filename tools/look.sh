#!/bin/sh
# dev helper: tools/look.sh CODE game players opts secs  -> runs bots in the background against :3123
URL=http://localhost:3123 node tools/bots.js "$@" > /tmp/pp-bots.log 2>&1 &
sleep 2; cat /tmp/pp-bots.log
