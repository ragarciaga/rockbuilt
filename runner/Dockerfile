# Rockbuilt self-hosted runner (docs/RUNNER.md). One CI job per container: the runner registers as
# ephemeral, runs one job, exits, and the platform (Docker `restart: always`, Railway's restart
# policy) starts a clean one. No sudo, no Docker socket, x64 or arm64.

# Node 22 on Debian 12. Each job still installs the project's Node with setup-node; this one runs
# the Playwright CLI below.
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

# Base tools and the system libraries Chromium needs, so E2E never runs the apt install.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git jq tar gzip unzip xz-utils \
 && npx -y playwright install-deps chromium \
 && useradd -m runner \
 && rm -rf /var/lib/apt/lists/* /root/.npm

# The latest GitHub Actions runner at build time. Rebuild the image about once a month: GitHub stops
# taking jobs on runners that fall far behind.
WORKDIR /home/runner
RUN arch="$(dpkg --print-architecture)"; case "$arch" in amd64) a=x64 ;; arm64) a=arm64 ;; *) echo "unsupported $arch"; exit 1 ;; esac \
 && v="$(curl -fsSL --retry 3 https://api.github.com/repos/actions/runner/releases/latest | jq -r .tag_name | sed 's/^v//')" \
 && curl -fsSL --retry 3 -o runner.tgz "https://github.com/actions/runner/releases/download/v${v}/actions-runner-linux-${a}-${v}.tar.gz" \
 && tar xzf runner.tgz && rm runner.tgz \
 && ./bin/installdependencies.sh \
 && rm -rf /var/lib/apt/lists/* \
 && chown -R runner:runner /home/runner

COPY entrypoint.sh /home/runner/entrypoint.sh
USER runner
ENTRYPOINT ["bash", "/home/runner/entrypoint.sh"]
