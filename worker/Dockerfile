# Custom RunPod Serverless worker: the stock ComfyUI worker plus
#  - ComfyUI-Frame-Interpolation: RIFE ("Smooth motion", 16 -> 32 fps)
#  - ComfyUI-KJNodes: WanVideoNAG (makes the negative prompt work at CFG 1) and ColorMatch (clip-to-clip colour drift)
# Models (Wan checkpoints, LoRAs) still come from the network volume.
FROM runpod/worker-comfyui:5.10.0-base

RUN comfy-node-install comfyui-frame-interpolation comfyui-kjnodes
# ColorMatch (KJNodes) needs this package; it is not pulled in by the node install.
RUN uv pip install color-matcher || pip install color-matcher

# Bake the RIFE 4.7 weights in so cold starts don't download them (~20 MB). If the path guess fails,
# the node downloads them itself on first use.
RUN d=$(ls -d /comfyui/custom_nodes/*rame*nterpolation* | head -1) \
 && mkdir -p "$d/ckpts/rife" \
 && (wget -q -O "$d/ckpts/rife/rife47.pth" https://github.com/styler00dollar/VSGAN-tensorrt-docker/releases/download/models/rife47.pth \
     || rm -f "$d/ckpts/rife/rife47.pth")

# Same handler.py as worker-comfyui 5.10.0 (copied unchanged from the upstream tag), kept in this repo so
# RunPod's GitHub check finds runpod.serverless.start. The base image already runs it via /start.sh.
COPY handler.py /handler.py
