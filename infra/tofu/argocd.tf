# Argo CD is the only thing installed by OpenTofu besides the secrets. From here on, what runs in the
# cluster is whatever the Git repository says (deploy/overlays/<environment>).

resource "helm_release" "argocd" {
  name             = "argocd"
  namespace        = "argocd"
  create_namespace = true
  repository       = "https://argoproj.github.io/argo-helm"
  chart            = "argo-cd"
  version          = "10.20.2"
  wait             = true
  timeout          = 900

  values = [yamlencode({
    # Not needed for this system: no single sign-on and no notifications.
    dex           = { enabled = false }
    notifications = { enabled = false }
  })]

  depends_on = [kind_cluster.this]
}

resource "helm_release" "applications" {
  name       = "argocd-apps"
  namespace  = "argocd"
  repository = "https://argoproj.github.io/argo-helm"
  chart      = "argocd-apps"
  version    = "2.0.10"

  values = [yamlencode({
    applications = {
      for name, app in merge(
        { for environment, namespace in local.environments : "monitor-${environment}" => { path = "deploy/overlays/${environment}", namespace = namespace } },
        { monitoring = { path = "deploy/monitoring", namespace = "monitoring" } },
        ) : name => {
        namespace  = "argocd"
        project    = "default"
        finalizers = ["resources-finalizer.argocd.argoproj.io"]
        source = {
          repoURL        = var.repo_url
          targetRevision = var.revision
          path           = app.path
        }
        destination = {
          server    = "https://kubernetes.default.svc"
          namespace = app.namespace
        }
        syncPolicy = {
          # Changes in Git are applied automatically; manual changes in the cluster are reverted.
          automated   = { prune = true, selfHeal = true }
          syncOptions = ["CreateNamespace=true"]
        }
      }
    }
  })]

  depends_on = [helm_release.argocd, kubernetes_secret_v1.app]
}
