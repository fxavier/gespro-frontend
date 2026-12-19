# ==============================================================================
# Stack: storage-prod
#
# A única stack Terraform que se aplica com a produção no Railway (ADR-0050 §2,
# §6). Provisiona só o bucket S3 dos documentos — anexos dos módulos e os PDF
# arquivados no encerramento (ADR-0035 §8) — e a identidade com que a app lá
# chega. O cálculo (ERP, Keycloak, Valkey, cron) e as bases vivem no Railway; o
# Terraform AWS que os servia está em infra/_arquivo-aws/.
#
#   - Bucket com versionamento, Object Lock GOVERNANCE (10 anos) e réplica noutra
#     região da UE — tudo do módulo `infra/modules/storage` (#575, #638, #644).
#   - `prevent_destroy` nos dois buckets (`proteger_contra_destruicao = true`).
#   - Utilizador IAM `gespro-app-storage-prod` com a política MÍNIMA da app e uma
#     chave de acesso. Desvio ao ADR-0022 §3 (federação, não chaves), registado no
#     ADR-0050 §2: não se verificou federação OIDC dos serviços Railway com a AWS.
#
# Nunca aplicado. Verificador offline:
#   terraform -chdir=infra/storage-prod init -backend=false
#   terraform -chdir=infra/storage-prod test
# ==============================================================================

terraform {
  required_version = ">= 1.10.0, < 2.0.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = local.default_tags
  }
}

# Região da réplica dos documentos (ADR-0020 §2).
provider "aws" {
  alias  = "replica"
  region = var.replica_region

  default_tags {
    tags = local.default_tags
  }
}

locals {
  project     = "gespro"
  environment = "prod"

  default_tags = {
    Project     = local.project
    Environment = local.environment
    ManagedBy   = "terraform"
    Stack       = "storage-prod"
  }
}

# ------------------------------------------------------------------------------
# Bucket dos documentos (e réplica)
# ------------------------------------------------------------------------------
module "storage" {
  source = "../modules/storage"

  providers = {
    aws         = aws
    aws.replica = aws.replica
  }

  project         = local.project
  environment     = local.environment
  expiration_days = 30
  allowed_origins = var.app_origins

  replica_region            = var.replica_region
  object_lock_retencao_anos = var.retencao_documentos_fiscais_anos
  object_lock_modo          = "GOVERNANCE" # porquê, em modules/storage/main.tf

  # prevent_destroy nos buckets: um plano que destrua ou substitua o bucket dos
  # documentos falha (#644). Retirá-lo é decisão humana registada.
  proteger_contra_destruicao = true

  tags = local.default_tags
}

# ------------------------------------------------------------------------------
# Identidade da app (serviço `erp` no Railway)
#
# O adaptador `apps/erp/src/lib/storage/objeto/s3.ts` usa a cadeia de
# credenciais por omissão do SDK: com AWS_ACCESS_KEY_ID e AWS_SECRET_ACCESS_KEY
# no ambiente do serviço, é esta chave que assina o PUT/GET/DELETE e o POST
# do browser (ADR-0017 §1).
#
# Política mínima, como a role da instância do App Runner tinha:
#   - Allow: só GetObject, PutObject, DeleteObject, só nos prefixos da app
#     (`tenant/…`, derivarKey em lib/storage/objeto/key.ts). Um DeleteObject num
#     bucket versionado cria um marcador de apagamento: a versão fica.
#   - Deny explícito do que encurtaria ou contornaria a retenção. Redundante com
#     o Allow — de propósito: uma política anexada mais tarde ao utilizador (ou a
#     um grupo) não reabre o bypass por engano.
# Sem ListBucket: a app nunca lista; e sem ele um GET de uma key inexistente
# devolve 403 em vez de 404, o que não revela que keys existem.
# ------------------------------------------------------------------------------
locals {
  bucket_arn = module.storage.bucket_arn

  # Acções que nenhuma credencial da app pode ter (ADR-0020 §2, ADR-0050 §2).
  acoes_proibidas_app = [
    "s3:BypassGovernanceRetention",
    "s3:DeleteObjectVersion",
    "s3:PutObjectRetention",
    "s3:PutObjectLegalHold",
    "s3:PutBucketObjectLockConfiguration",
    "s3:PutBucketVersioning",
    "s3:PutLifecycleConfiguration",
    "s3:PutReplicationConfiguration",
    "s3:PutBucketPolicy",
    "s3:DeleteBucket",
  ]

  politica_app = {
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ObjectosDaApp"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = [for p in var.app_prefixos : "${local.bucket_arn}/${p}*"]
      },
      {
        Sid      = "NuncaEncurtarNemContornarARetencao"
        Effect   = "Deny"
        Action   = local.acoes_proibidas_app
        Resource = [local.bucket_arn, "${local.bucket_arn}/*"]
      },
    ]
  }
}

resource "aws_iam_user" "app" {
  name = "${local.project}-app-storage-${local.environment}"
  path = "/${local.project}/"

  tags = merge(local.default_tags, {
    Purpose = "credencial-s3-da-app-no-railway"
  })
}

resource "aws_iam_user_policy" "app" {
  name   = "s3-documentos"
  user   = aws_iam_user.app.name
  policy = jsonencode(local.politica_app)
}

# A chave nasce no `apply` e vive no estado remoto (bucket cifrado, versionado,
# sem acesso público — infra/bootstrap). Sai SÓ por `terraform output -raw` para
# a variável selada do serviço `erp` no Railway; nunca entra no repositório.
# Rodar: `terraform apply -replace=aws_iam_access_key.app`, actualizar o
# Railway, reimplantar, confirmar um upload — a chave antiga morre no apply.
resource "aws_iam_access_key" "app" {
  user = aws_iam_user.app.name
}

# ==============================================================================
# Dados pessoais (#834, ADR-0056)
# ==============================================================================

# ------------------------------------------------------------------------------
# §2 — Bucket dos documentos pessoais (colaborador, motorista)
#
# A app escolhe o bucket pela key (`bucketDaKey`, apps/erp/src/lib/storage/objeto/
# url-bucket.ts): os recursos de `RECURSOS_PESSOAIS` vão para `S3_PESSOAL_BUCKET`.
#   - Sem Object Lock: um documento removido a pedido do titular não fica dez anos.
#   - Versionado, e as versões apagadas expiram ao fim de
#     `retencao_versoes_pessoais_dias` (30): o tempo de desfazer um engano, não mais.
#   - Sem réplica: seria mais uma cópia a purgar. A perda do bucket cobre-a o
#     `prevent_destroy`; uma perda regional não está coberta (como na ADR-0020).
# ------------------------------------------------------------------------------
module "storage_pessoal" {
  source = "../modules/storage"

  providers = {
    aws         = aws
    aws.replica = aws.replica
  }

  project         = local.project
  environment     = local.environment
  nome            = "pessoal"
  expiration_days = 30
  allowed_origins = var.app_origins

  replica_region            = null
  object_lock_retencao_anos = 0
  noncurrent_dias_sem_lock  = var.retencao_versoes_pessoais_dias

  proteger_contra_destruicao = true

  tags = merge(local.default_tags, { DadosPessoais = "sim" })
}

locals {
  bucket_pessoal_arn = module.storage_pessoal.bucket_arn

  # Mesma forma da política do bucket geral: Get/Put/DeleteObject nos prefixos
  # da app e Deny explícito do que apagaria versões ou mudaria a retenção.
  politica_app_pessoal = {
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ObjectosPessoaisDaApp"
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = [for p in var.app_prefixos : "${local.bucket_pessoal_arn}/${p}*"]
      },
      {
        Sid      = "NuncaApagarVersoesNemMudarARetencao"
        Effect   = "Deny"
        Action   = local.acoes_proibidas_app
        Resource = [local.bucket_pessoal_arn, "${local.bucket_pessoal_arn}/*"]
      },
    ]
  }
}

resource "aws_iam_user_policy" "app_pessoal" {
  name   = "s3-documentos-pessoais"
  user   = aws_iam_user.app.name
  policy = jsonencode(local.politica_app_pessoal)
}

# ------------------------------------------------------------------------------
# §3 — Role de emergência para a purga (docs/runbooks/purga-dados-pessoais.md §4)
#
# Assumida por uma pessoa da conta, com MFA, durante no máximo uma hora, para
# destruir uma versão retida. Quem a pode assumir decide-se fora deste IaC: é
# preciso dar `sts:AssumeRole` sobre este ARN a essa pessoa (IAM Identity Center
# ou utilizador IAM) — [HUMANO], ADR-0056 §3. A credencial da app continua com o
# Deny explícito: esta role é a única porta.
# ------------------------------------------------------------------------------
data "aws_caller_identity" "atual" {}

locals {
  buckets_purgaveis = compact([
    module.storage.bucket_arn,
    module.storage.replica_bucket_arn,
    module.storage_pessoal.bucket_arn,
  ])

  confianca_purga = {
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "SoPessoasDaContaComMFA"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.atual.account_id}:root" }
        Action    = "sts:AssumeRole"
        Condition = { Bool = { "aws:MultiFactorAuthPresent" = "true" } }
      },
    ]
  }

  politica_purga = {
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ListarVersoes"
        Effect   = "Allow"
        Action   = ["s3:ListBucketVersions"]
        Resource = local.buckets_purgaveis
      },
      {
        Sid      = "PurgarVersoes"
        Effect   = "Allow"
        Action   = ["s3:GetObjectRetention", "s3:DeleteObjectVersion", "s3:BypassGovernanceRetention"]
        Resource = flatten([for b in local.buckets_purgaveis : [for p in var.app_prefixos : "${b}/${p}*"]])
      },
    ]
  }
}

resource "aws_iam_role" "purga" {
  name                 = "${local.project}-purga-dados-pessoais-${local.environment}"
  path                 = "/${local.project}/"
  assume_role_policy   = jsonencode(local.confianca_purga)
  max_session_duration = 3600

  tags = merge(local.default_tags, {
    Purpose = "purga-de-versoes-retidas-a-pedido-do-titular"
  })
}

resource "aws_iam_role_policy" "purga" {
  name   = "purga-versoes"
  role   = aws_iam_role.purga.id
  policy = jsonencode(local.politica_purga)
}

# ------------------------------------------------------------------------------
# §3 — Trilho CloudTrail com eventos de dados (escritas) dos três buckets
#
# O CloudTrail não regista apagamentos de objectos por omissão. Este trilho
# regista só ESCRITAS de objectos (PutObject, DeleteObject, DeleteObjectVersion…)
# nos três buckets — a prova de uma purga (runbook §6) — e nenhum evento de
# gestão nem leitura (custo e ruído). Multi-região porque a réplica vive noutra.
# Os registos levam as keys, que trazem o nome do ficheiro: o bucket do trilho é
# privado, versionado, e os registos expiram ao fim de `retencao_trilho_dias`.
# ------------------------------------------------------------------------------
locals {
  trilho_nome = "${local.project}-trilho-s3-${local.environment}"
  trilho_arn  = "arn:aws:cloudtrail:${var.aws_region}:${data.aws_caller_identity.atual.account_id}:trail/${local.trilho_nome}"
}

resource "aws_s3_bucket" "trilho" {
  bucket = local.trilho_nome
  tags   = merge(local.default_tags, { Purpose = "registos-cloudtrail-s3" })

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "trilho" {
  bucket = aws_s3_bucket.trilho.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "trilho" {
  bucket = aws_s3_bucket.trilho.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "trilho" {
  bucket = aws_s3_bucket.trilho.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "trilho" {
  bucket = aws_s3_bucket.trilho.id

  rule {
    id     = "expirar-registos"
    status = "Enabled"

    filter {}

    expiration {
      days = var.retencao_trilho_dias
    }

    noncurrent_version_expiration {
      noncurrent_days = 30
    }
  }

  depends_on = [aws_s3_bucket_versioning.trilho]
}

resource "aws_s3_bucket_policy" "trilho" {
  bucket = aws_s3_bucket.trilho.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "CloudTrailLeAcl"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:GetBucketAcl"
        Resource  = aws_s3_bucket.trilho.arn
        Condition = { StringEquals = { "aws:SourceArn" = local.trilho_arn } }
      },
      {
        Sid       = "CloudTrailEscreve"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.trilho.arn}/AWSLogs/${data.aws_caller_identity.atual.account_id}/*"
        Condition = {
          StringEquals = {
            "s3:x-amz-acl"  = "bucket-owner-full-control"
            "aws:SourceArn" = local.trilho_arn
          }
        }
      },
    ]
  })

  depends_on = [aws_s3_bucket_public_access_block.trilho]
}

resource "aws_cloudtrail" "dados_s3" {
  name                          = local.trilho_nome
  s3_bucket_name                = aws_s3_bucket.trilho.id
  is_multi_region_trail         = true
  include_global_service_events = false
  enable_log_file_validation    = true

  dynamic "advanced_event_selector" {
    for_each = local.buckets_purgaveis
    content {
      name = "escritas-${advanced_event_selector.key}"

      field_selector {
        field  = "eventCategory"
        equals = ["Data"]
      }
      field_selector {
        field  = "resources.type"
        equals = ["AWS::S3::Object"]
      }
      field_selector {
        field  = "readOnly"
        equals = ["false"]
      }
      field_selector {
        field       = "resources.ARN"
        starts_with = ["${advanced_event_selector.value}/"]
      }
    }
  }

  tags = local.default_tags

  depends_on = [aws_s3_bucket_policy.trilho]
}

# ==============================================================================
# Cópias lógicas das bases, fora do Railway (#716, ADR-0020 §2)
#
# O serviço cron `copia-bd` (infra/railway/copia-bd) escreve aqui, uma vez por
# dia, um pg_dump cifrado com age de `erp-db` e de `keycloak-db`. É a cópia que
# sobrevive a um erro de operação no projecto Railway ou a um incidente do
# fornecedor — o PITR vive no mesmo projecto.
#   - Object Lock GOVERNANCE de `retencao_copias_bd_dias` (35): nenhuma cópia
#     sai antes disso; as correntes expiram ao fim do mesmo prazo.
#   - Credencial própria que SÓ escreve (PutObject). Restaurar lê com uma
#     credencial humana — runbook restauro-bd §Cópia lógica.
#   - Leva dados pessoais (são as bases): uma purga (ADR-0056) não chega a estas
#     cópias, que expiram ao fim da retenção — registado no runbook.
# ==============================================================================
resource "aws_s3_bucket" "copias_bd" {
  bucket              = "${local.project}-copias-bd-${local.environment}"
  object_lock_enabled = true
  tags                = merge(local.default_tags, { Purpose = "copias-logicas-das-bases", DadosPessoais = "sim" })

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "copias_bd" {
  bucket = aws_s3_bucket.copias_bd.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "copias_bd" {
  bucket = aws_s3_bucket.copias_bd.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "copias_bd" {
  bucket = aws_s3_bucket.copias_bd.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_object_lock_configuration" "copias_bd" {
  bucket = aws_s3_bucket.copias_bd.id

  rule {
    default_retention {
      mode = "GOVERNANCE"
      days = var.retencao_copias_bd_dias
    }
  }

  depends_on = [aws_s3_bucket_versioning.copias_bd]
}

resource "aws_s3_bucket_lifecycle_configuration" "copias_bd" {
  bucket = aws_s3_bucket.copias_bd.id

  rule {
    id     = "expirar-copias"
    status = "Enabled"

    filter {}

    expiration {
      days = var.retencao_copias_bd_dias
    }

    # A versão só passa a não corrente no fim da retenção: sai no dia seguinte.
    noncurrent_version_expiration {
      noncurrent_days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  depends_on = [aws_s3_bucket_versioning.copias_bd]
}

locals {
  politica_copias_bd = {
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "SoEscreverCopias"
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = ["${aws_s3_bucket.copias_bd.arn}/*"]
      },
      {
        Sid      = "NuncaApagarNemMudarARetencao"
        Effect   = "Deny"
        Action   = concat(local.acoes_proibidas_app, ["s3:DeleteObject"])
        Resource = [aws_s3_bucket.copias_bd.arn, "${aws_s3_bucket.copias_bd.arn}/*"]
      },
    ]
  }
}

resource "aws_iam_user" "copias_bd" {
  name = "${local.project}-copias-bd-${local.environment}"
  path = "/${local.project}/"

  tags = merge(local.default_tags, { Purpose = "credencial-do-servico-copia-bd-no-railway" })
}

resource "aws_iam_user_policy" "copias_bd" {
  name   = "s3-copias-bd"
  user   = aws_iam_user.copias_bd.name
  policy = jsonencode(local.politica_copias_bd)
}

# Mesmo regime da chave da app (README): nasce no apply e sai só por
# `terraform output -raw` para as variáveis seladas do serviço `copia-bd`.
resource "aws_iam_access_key" "copias_bd" {
  user = aws_iam_user.copias_bd.name
}
