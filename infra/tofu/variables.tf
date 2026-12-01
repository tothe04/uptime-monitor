variable "cluster_name" {
  description = "Name of the local kind cluster."
  type        = string
  default     = "uptime-monitor"
}

variable "repo_url" {
  description = "Git repository Argo CD deploys from. It must be readable without credentials (a public repository)."
  type        = string
  default     = "https://github.com/tothe04/uptime-monitor.git"
}

variable "revision" {
  description = "Git branch Argo CD follows."
  type        = string
  default     = "main"
}

variable "staging_port" {
  description = "Port on 127.0.0.1 that serves the staging API."
  type        = number
  default     = 8081
}

variable "production_port" {
  description = "Port on 127.0.0.1 that serves the production API."
  type        = number
  default     = 8082
}

variable "demo_port" {
  description = "Port on 127.0.0.1 that serves the demo target of the staging environment."
  type        = number
  default     = 8040
}
