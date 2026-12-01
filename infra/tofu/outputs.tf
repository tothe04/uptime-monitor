output "kubeconfig" {
  description = "Path of the kubeconfig file, relative to the repository."
  value       = "infra/.kube/config"
}

output "staging_url" {
  value = "http://127.0.0.1:${var.staging_port}"
}

output "production_url" {
  value = "http://127.0.0.1:${var.production_port}"
}

output "demo_url" {
  value = "http://127.0.0.1:${var.demo_port}"
}

output "staging_api_token" {
  description = "Bearer token of the staging API."
  value       = random_password.api_token["staging"].result
  sensitive   = true
}

output "production_api_token" {
  description = "Bearer token of the production API."
  value       = random_password.api_token["production"].result
  sensitive   = true
}
