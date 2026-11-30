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
  existing_zone_id = var.dns.existing_zone_id
}
