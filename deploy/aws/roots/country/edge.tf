module "ingress" {
  for_each  = var.deployment.cells
  source    = "../../modules/ingress"
  providers = { aws = aws.country }
  scope     = "es"
  cell_id   = each.key
  network = {
    vpc_id                 = module.network.network.vpc_id
    public_subnet_ids      = module.network.network.public_subnet_ids
    node_security_group_id = module.cell[each.key].cell.node_security_group_id
  }
  ports              = { tcp = [443], udp = [51820] }
  worker_group_names = module.cell[each.key].worker_group_names
}
module "dns" {
  source           = "../../modules/dns"
  providers        = { aws = aws.country }
  scope            = "es"
  zone_name        = "es.waitron.io"
  create_zone      = var.dns.create_zone
  practice         = var.dns.practice
  existing_zone_id = var.dns.existing_zone_id
}
resource "aws_route53_record" "practice" {
  for_each        = var.dns.practice ? toset(["apex", "wildcard"]) : toset([])
  provider        = aws.country
  zone_id         = module.dns.dns.zone_id
  name            = each.key == "apex" ? module.dns.dns.name : "*.${module.dns.dns.name}"
  type            = "A"
  allow_overwrite = false
  alias {
    name                   = module.ingress["es-01"].ingress.dns_name
    zone_id                = module.ingress["es-01"].ingress.zone_id
    evaluate_target_health = true
  }
}
