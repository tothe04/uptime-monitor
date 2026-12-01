# Secrets are generated here and never stored in Git. They live in the OpenTofu state
# (infra/tofu/terraform.tfstate, git-ignored) and in the cluster. Argo CD deploys everything else.

resource "kubernetes_namespace_v1" "environment" {
  for_each = local.environments

  metadata {
    name = each.value
  }

  depends_on = [kind_cluster.this]
}

resource "random_password" "postgres" {
  for_each = local.environments
  length   = 32
  special  = false
}

resource "random_password" "api_token" {
  for_each = local.environments
  length   = 48
  special  = false
}

resource "kubernetes_secret_v1" "app" {
  for_each = local.environments

  metadata {
    name      = "monitor-secrets"
    namespace = kubernetes_namespace_v1.environment[each.key].metadata[0].name
  }

  data = {
    POSTGRES_PASSWORD = random_password.postgres[each.key].result
    API_TOKEN         = random_password.api_token[each.key].result
    DATABASE_URL      = "postgres://monitor:${random_password.postgres[each.key].result}@postgres:5432/monitor"
  }
}
