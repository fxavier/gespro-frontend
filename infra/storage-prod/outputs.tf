output "s3_bucket_name" {
  description = "Nome do bucket dos documentos — valor de S3_BUCKET no serviço `erp`"
  value       = module.storage.bucket_name
}

output "s3_replica_bucket_name" {
  description = "Nome do bucket réplica, na replica_region"
  value       = module.storage.replica_bucket_name
}

output "object_lock" {
  description = "Object Lock do bucket: modo, anos de retenção e dias até expirar uma versão não corrente"
  value       = module.storage.object_lock
}

output "app_access_key_id" {
  description = "Id da chave de acesso da app — valor de AWS_ACCESS_KEY_ID no Railway (`terraform output -raw app_access_key_id`)"
  value       = aws_iam_access_key.app.id
  sensitive   = true
}

output "app_secret_access_key" {
  description = "Segredo da chave de acesso da app — valor de AWS_SECRET_ACCESS_KEY no Railway (`terraform output -raw app_secret_access_key`). Nunca no repositório nem em logs."
  value       = aws_iam_access_key.app.secret
  sensitive   = true
}

# O que se põe no serviço `erp` do Railway (variáveis seladas para as duas
# últimas). Os valores das chaves NÃO estão aqui: só o comando que os dá.
output "variaveis_railway" {
  description = "Variáveis do serviço `erp` no Railway: nome → valor (ou o comando que o dá, para a chave)"
  value = {
    STORAGE_DRIVER        = "s3"
    S3_BUCKET             = module.storage.bucket_name
    S3_PESSOAL_BUCKET     = module.storage_pessoal.bucket_name
    S3_REGION             = var.aws_region
    AWS_ACCESS_KEY_ID     = "terraform -chdir=infra/storage-prod output -raw app_access_key_id"
    AWS_SECRET_ACCESS_KEY = "terraform -chdir=infra/storage-prod output -raw app_secret_access_key"
  }
}

output "s3_pessoal_bucket_name" {
  description = "Nome do bucket dos documentos pessoais — valor de S3_PESSOAL_BUCKET no serviço `erp` (#834, ADR-0056 §2)"
  value       = module.storage_pessoal.bucket_name
}

output "purga_role_arn" {
  description = "ARN da role de emergência da purga (runbook purga-dados-pessoais §4). Quem a pode assumir é decisão [HUMANO]."
  value       = aws_iam_role.purga.arn
}

output "trilho_s3" {
  description = "Trilho CloudTrail com as escritas de objectos nos três buckets (ADR-0056 §3)"
  value = {
    nome          = aws_cloudtrail.dados_s3.name
    bucket        = aws_s3_bucket.trilho.id
    retencao_dias = var.retencao_trilho_dias
  }
}

# Variáveis do serviço `copia-bd` no Railway (#716). As chaves e o destinatário
# age não estão aqui: só o comando que as dá (a chave age gera-se fora — runbook).
output "variaveis_railway_copia_bd" {
  description = "Variáveis do serviço `copia-bd` no Railway: nome → valor (ou o comando que o dá)"
  value = {
    COPIAS_S3_BUCKET      = aws_s3_bucket.copias_bd.id
    AWS_REGION            = var.aws_region
    AWS_ACCESS_KEY_ID     = "terraform -chdir=infra/storage-prod output -raw copias_bd_access_key_id"
    AWS_SECRET_ACCESS_KEY = "terraform -chdir=infra/storage-prod output -raw copias_bd_secret_access_key"
  }
}

output "copias_bd" {
  description = "Bucket das cópias lógicas das bases e a sua retenção (#716)"
  value = {
    bucket        = aws_s3_bucket.copias_bd.id
    retencao_dias = var.retencao_copias_bd_dias
  }
}

output "copias_bd_access_key_id" {
  description = "Id da chave do serviço `copia-bd` (só escreve no bucket de cópias)"
  value       = aws_iam_access_key.copias_bd.id
  sensitive   = true
}

output "copias_bd_secret_access_key" {
  description = "Segredo da chave do serviço `copia-bd` — directo para a variável selada. Nunca no repositório nem em logs."
  value       = aws_iam_access_key.copias_bd.secret
  sensitive   = true
}
