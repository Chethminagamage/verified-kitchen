#!/usr/bin/env bash
#
# Starts the local Label Studio used to label the camera frames:
#   http://localhost:8091   (login: ~/vk-data/label-studio-login.txt)
#
# Frames are served from ~/vk-data; nothing is uploaded anywhere.
# Leave the window open while labelling; Ctrl+C stops it (labels are kept).

set -euo pipefail
L=~/vk-data/label-studio-login.txt
export LABEL_STUDIO_USERNAME=$(grep ^email= "$L" | cut -d= -f2)
export LABEL_STUDIO_PASSWORD=$(grep ^password= "$L" | cut -d= -f2)
export LABEL_STUDIO_USER_TOKEN=$(grep ^token= "$L" | cut -d= -f2)
export LABEL_STUDIO_LOCAL_FILES_SERVING_ENABLED=true
export LABEL_STUDIO_LOCAL_FILES_DOCUMENT_ROOT=$HOME/vk-data
export LABEL_STUDIO_BASE_DATA_DIR=$HOME/vk-data/label-studio
export LABEL_STUDIO_DISABLE_SIGNUP_WITHOUT_LINK=true
echo "Label Studio: http://localhost:8091  (login in $L)"
exec ~/.local/bin/label-studio start --no-browser --port 8091 --internal-host 127.0.0.1
