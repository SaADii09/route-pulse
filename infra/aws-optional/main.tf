# main.tf — OPTIONAL AWS sketch (ECS Fargate + ALB + CloudFront).
#
# Every single resource below is gated with `count = var.enable_aws ? 1 : 0`,
# and variables.tf defaults `enable_aws = false`. Applying this directory
# therefore creates NOTHING unless that variable is flipped explicitly:
#
#   terraform plan -var="enable_aws=true" -var="vpc_id=..." \
#     -var="subnet_ids=[...]" -var="router_image=<registry>/<image>:<tag>"
#
# This is a sketch, not a production reference: no TLS/ACM certificate, no
# WAF, no autoscaling, inline security-group rules, a single router task.
# The default RoutePulse deployment is free-first (Render + HF Spaces +
# Vercel static) and touches none of this. See ./README.md.

terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

# ---------------------------------------------------------------------------
# Security groups (inline rules keep the sketch short; AWS recommends the
# dedicated aws_vpc_security_group_* resources for production).

resource "aws_security_group" "alb" {
  count = var.enable_aws ? 1 : 0

  name        = "route-pulse-optional-alb"
  description = "Optional RoutePulse ALB: inbound HTTP from the internet"
  vpc_id      = var.vpc_id

  ingress {
    description = "HTTP from anywhere (CloudFront and direct)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    description = "All outbound"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "tasks" {
  count = var.enable_aws ? 1 : 0

  name        = "route-pulse-optional-tasks"
  description = "Optional RoutePulse Fargate tasks: inbound from the ALB only"
  vpc_id      = var.vpc_id

  ingress {
    description     = "Router traffic from the ALB"
    from_port       = var.container_port
    to_port         = var.container_port
    protocol        = "tcp"
    security_groups = [aws_security_group.alb[0].id]
  }

  egress {
    description = "All outbound"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ---------------------------------------------------------------------------
# ALB fronting the router task.

resource "aws_lb" "route_pulse" {
  count = var.enable_aws ? 1 : 0

  name                       = "route-pulse-optional"
  internal                   = false
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.alb[0].id]
  subnets                    = var.subnet_ids
  enable_deletion_protection = false
}

resource "aws_lb_target_group" "router" {
  count = var.enable_aws ? 1 : 0

  name        = "route-pulse-optional"
  port        = var.container_port
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = var.vpc_id

  health_check {
    path                = "/health"
    matcher             = "200"
    interval            = 30
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "http" {
  count = var.enable_aws ? 1 : 0

  load_balancer_arn = aws_lb.route_pulse[0].arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.router[0].arn
  }
}

# ---------------------------------------------------------------------------
# ECS Fargate: one router task. The image reference comes from
# var.router_image, supplied at apply time and never committed.

resource "aws_ecs_cluster" "route_pulse" {
  count = var.enable_aws ? 1 : 0

  name = "route-pulse-optional"
}

resource "aws_iam_role" "execution" {
  count = var.enable_aws ? 1 : 0

  name = "route-pulse-optional-ecs-execution"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "ecs-tasks.amazonaws.com" }
        Action    = "sts:AssumeRole"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "execution" {
  count = var.enable_aws ? 1 : 0

  role       = aws_iam_role.execution[0].name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_ecs_task_definition" "router" {
  count = var.enable_aws ? 1 : 0

  family                   = "route-pulse-optional-router"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.execution[0].arn

  container_definitions = jsonencode([
    {
      name      = "router"
      image     = var.router_image
      essential = true

      portMappings = [
        {
          containerPort = var.container_port
          protocol      = "tcp"
        }
      ]

      environment = [
        { name = "ROUTER_PORT", value = tostring(var.container_port) },
        { name = "GRAPH_SEED", value = tostring(var.graph_seed) }
      ]
    }
  ])
}

resource "aws_ecs_service" "router" {
  count = var.enable_aws ? 1 : 0

  name            = "route-pulse-optional-router"
  cluster         = aws_ecs_cluster.route_pulse[0].id
  task_definition = aws_ecs_task_definition.router[0].arn
  desired_count   = 1
  launch_type     = "FARGATE"

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = [aws_security_group.tasks[0].id]
    assign_public_ip = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.router[0].arn
    container_name   = "router"
    container_port   = var.container_port
  }

  depends_on = [aws_lb_listener.http]
}

# ---------------------------------------------------------------------------
# CloudFront in front of the ALB. The default cache behaviour passes requests
# through (no caching) because this is an API-backed console, not static
# content.

resource "aws_cloudfront_distribution" "route_pulse" {
  count = var.enable_aws ? 1 : 0

  enabled     = true
  price_class = "PriceClass_100"
  comment     = "Optional RoutePulse distribution (only when enable_aws = true)"

  origin {
    domain_name = aws_lb.route_pulse[0].dns_name
    origin_id   = "route-pulse-optional-alb"

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = "route-pulse-optional-alb"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true

    # Pass-through caching: the upstream is an API, not static assets.
    min_ttl     = 0
    default_ttl = 0
    max_ttl     = 0

    forwarded_values {
      query_string = true

      cookies {
        forward = "all"
      }
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }
}
