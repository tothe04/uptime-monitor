# Tools for the local cluster, so that the host only needs Docker: OpenTofu, kubectl and the Docker CLI
# (kind nodes are Docker containers). Binaries are verified against checksums written down here.
FROM docker:28.5.2-cli@sha256:625d9431a9f54c5a2bc90f24f0e1c3d55b1349fd857dd85035f98c2c9acbdd4d

ARG TARGETARCH
ARG TOFU_VERSION=1.13.11
ARG KUBECTL_VERSION=v1.34.13

RUN apk add --no-cache bash curl unzip ca-certificates \
 && case "$TARGETARCH" in \
      amd64) TOFU_SHA=3bbd03884e96daa05e11c94ae3d785ba4506d945993c636868eb9b847e3298ba; \
             KUBECTL_SHA=b4bb494e9466a7a94bb851414548bc0d3e2f8da90757e6eccc3371e648648591 ;; \
      arm64) TOFU_SHA=9ac9aba534832edfa9d667a818841374ec04c3355dd22d746fc3ca66a50f4c6a; \
             KUBECTL_SHA=66e8283d52d9bc1f9c0e9daade7c971cd20db5a379306862897dfb25395f3e03 ;; \
      *) echo "unsupported architecture: $TARGETARCH" >&2; exit 2 ;; \
    esac \
 && curl -fsSL "https://github.com/opentofu/opentofu/releases/download/v${TOFU_VERSION}/tofu_${TOFU_VERSION}_linux_${TARGETARCH}.zip" -o /tmp/tofu.zip \
 && echo "${TOFU_SHA}  /tmp/tofu.zip" | sha256sum -c - \
 && unzip -q /tmp/tofu.zip tofu -d /usr/local/bin \
 && curl -fsSL "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${TARGETARCH}/kubectl" -o /usr/local/bin/kubectl \
 && echo "${KUBECTL_SHA}  /usr/local/bin/kubectl" | sha256sum -c - \
 && chmod +x /usr/local/bin/kubectl /usr/local/bin/tofu \
 && rm /tmp/tofu.zip

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
