# Test-only image: the shipped Dockerfile only bundles the docker CLI, so
# --container-engine podman needs the podman CLI added on top just to
# exercise this scenario. Built from the published image rather than the
# local build context since this scenario tests engine plumbing, not
# whatever's currently being worked on.
FROM hbenali/frontail:2.40@sha256:119a3f6793743d05331ef93d46968f6c06176b6d6fad4532d1e97bd6480d099a
USER root
RUN apk add --no-cache podman
