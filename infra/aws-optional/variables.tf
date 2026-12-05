# variables.tf — inputs for the OPTIONAL AWS sketch.
#
# The master switch is `enable_aws` and it defaults to false: with no
# variables supplied, `terraform plan/apply` in this directory creates zero
# resources. RoutePulse is free-first; nothing here applies unless
# explicitly enabled.

variable "enable_aws" {
  description = "Master switch for every resource in main.tf. When false (the default) all resources are skipped via `count = 0`. RoutePulse is free-first; leave this false unless you explicitly want the paid AWS path."
  type        = bool
  default     = false
}

variable "aws_region" {
  description = "AWS region for the optional stack (used only when enable_aws = true)."
  type        = string
  default     = "us-east-1"
}

variable "vpc_id" {
  description = "Existing VPC to deploy into. The sketch does not create a VPC. Required only when enable_aws = true."
  type        = string
  default     = ""
}

variable "subnet_ids" {
  description = "Existing subnets spanning at least two AZs (ALB requirement). Required only when enable_aws = true."
  type        = list(string)
  default     = []
}

variable "router_image" {
  description = "Pre-pushed container image reference for the router service. Supply at apply time (-var or tfvars); never commit a registry host here. Required only when enable_aws = true."
  type        = string
  default     = ""
}

variable "container_port" {
  description = "Port the router container listens on (ROUTER_PORT is set to this inside the task)."
  type        = number
  default     = 8200
}

variable "graph_seed" {
  description = "GRAPH_SEED for the router container (deterministic bundled graph)."
  type        = number
  default     = 20261205
}
