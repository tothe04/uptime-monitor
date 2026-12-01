locals {
  # The same node image as the local labs; pinned by digest.
  node_image = "kindest/node:v1.34.11@sha256:44e222ee2132dab25ff87301682f89eb82c7880ea3a1bf543bfe9708fd08d67d"
  kubeconfig = "${abspath(path.module)}/../.kube/config"

  # Two isolated environments in one cluster: one namespace each.
  environments = {
    staging    = "monitor-staging"
    production = "monitor-production"
  }
}

resource "kind_cluster" "this" {
  name            = var.cluster_name
  node_image      = local.node_image
  wait_for_ready  = true
  kubeconfig_path = local.kubeconfig

  kind_config {
    kind        = "Cluster"
    api_version = "kind.x-k8s.io/v1alpha4"

    networking {
      api_server_address = "127.0.0.1"
    }

    node {
      role = "control-plane"

      # NodePorts of the Services (see deploy/overlays), published on the local machine only.
      extra_port_mappings {
        container_port = 30081
        host_port      = var.staging_port
        listen_address = "127.0.0.1"
      }
      extra_port_mappings {
        container_port = 30082
        host_port      = var.production_port
        listen_address = "127.0.0.1"
      }
      extra_port_mappings {
        container_port = 30040
        host_port      = var.demo_port
        listen_address = "127.0.0.1"
      }
    }
  }
}

provider "kubernetes" {
  host                   = kind_cluster.this.endpoint
  cluster_ca_certificate = kind_cluster.this.cluster_ca_certificate
  client_certificate     = kind_cluster.this.client_certificate
  client_key             = kind_cluster.this.client_key
}

provider "helm" {
  kubernetes = {
    host                   = kind_cluster.this.endpoint
    cluster_ca_certificate = kind_cluster.this.cluster_ca_certificate
    client_certificate     = kind_cluster.this.client_certificate
    client_key             = kind_cluster.this.client_key
  }
}
