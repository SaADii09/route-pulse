# infra/aws-optional — OPTIONAL, NON-DEFAULT, OFF by default

**This directory is optional.** RoutePulse is a **free-first** project: the
default deployment path is Render (two free-plan services) + Hugging Face
Spaces (free Docker Space) + Vercel (free static console). **Nothing in this
directory is part of that default, and nothing here is created unless you
explicitly enable it.**

## How the off-switch works

- `variables.tf` declares `enable_aws` with **`default = false`**.
- **Every** resource in `main.tf` is gated with:

  ```hcl
  count = var.enable_aws ? 1 : 0
  ```

- With no variables supplied, `terraform plan` / `terraform apply` in this
  directory provisions **zero** resources. It is inert by construction.

## What the sketch contains (only when explicitly enabled)

An ECS Fargate sketch for the router service behind an ALB, fronted by
CloudFront:

- Two security groups (ALB: HTTP in from anywhere; tasks: in from the ALB only).
- `aws_lb` (ALB) + target group (health check `GET /health`, expects `200`) + HTTP listener.
- ECS cluster, Fargate task definition (router image from `var.router_image`,
  `ROUTER_PORT` and `GRAPH_SEED` injected as task environment variables),
  and one Fargate service.
- CloudFront distribution (pass-through caching, HTTPS redirect).

## What you must supply if you ever enable it

| Variable        | Why                                                        |
| --------------- | ---------------------------------------------------------- |
| `enable_aws`    | Set to `true` to create anything at all.                   |
| `vpc_id`        | The sketch does not create a VPC.                          |
| `subnet_ids`    | At least two AZs (ALB requirement).                        |
| `router_image`  | A container image you pushed yourself; never committed.    |

## Costs

Unlike the free-first default, **this stack costs real money** (ALB hours,
Fargate vCPU/memory, data transfer; CloudFront free tier may offset some
egress). There is no TLS/ACM, WAF, autoscaling, or multi-service wiring here —
it is a sketch, not a production reference.

## Applying (only if you really want to)

```sh
cd infra/aws-optional
terraform init
terraform plan -var="enable_aws=true" -var="vpc_id=<your-vpc>" \
  -var='subnet_ids=["<subnet-a>","<subnet-b>"]' \
  -var="router_image=<registry>/<image>:<tag>"
```

If you do nothing, this directory stays exactly what it is: a dormant sketch.
