# ==============================================================================
# storage-prod — dados pessoais (#834, ADR-0054 §2 e §3). Offline:
#
#   terraform -chdir=infra/storage-prod init -backend=false
#   terraform -chdir=infra/storage-prod test
#
# Trava três decisões:
#   1. os documentos pessoais têm bucket próprio, sem Object Lock, com as versões
#      apagadas a expirar em dias e não em onze anos — e a app chega lá com a
#      mesma política mínima;
#   2. a purga é feita por uma role de emergência, com MFA, que só lista, lê a
#      retenção e apaga versões dos prefixos `tenant/`;
#   3. há um trilho CloudTrail com eventos de dados (escritas) dos três buckets.
# ==============================================================================

mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
}

mock_provider "aws" {
  alias = "replica"
}

override_resource {
  target          = module.storage.aws_s3_bucket.uploads_protegido
  override_during = plan
  values = {
    id  = "gespro-uploads-prod"
    arn = "arn:aws:s3:::gespro-uploads-prod"
  }
}

override_resource {
  target          = module.storage.aws_s3_bucket.replica_protegido
  override_during = plan
  values = {
    id  = "gespro-uploads-prod-replica"
    arn = "arn:aws:s3:::gespro-uploads-prod-replica"
  }
}

override_resource {
  target          = module.storage_pessoal.aws_s3_bucket.uploads_protegido
  override_during = plan
  values = {
    id  = "gespro-pessoal-prod"
    arn = "arn:aws:s3:::gespro-pessoal-prod"
  }
}

override_resource {
  target          = aws_s3_bucket.trilho
  override_during = plan
  values = {
    id  = "gespro-trilho-s3-prod"
    arn = "arn:aws:s3:::gespro-trilho-s3-prod"
  }
}

variables {
  aws_region     = "eu-central-1"
  replica_region = "eu-west-1"
  app_origins    = ["https://app.example.com"]
}

# ------------------------------------------------------------------------------
# 1. Bucket dos documentos pessoais
# ------------------------------------------------------------------------------

run "bucket_pessoal_sem_object_lock_e_retencao_curta" {
  command = plan

  assert {
    condition     = output.s3_pessoal_bucket_name == "gespro-pessoal-prod"
    error_message = "O bucket dos documentos pessoais é gespro-pessoal-prod."
  }

  assert {
    condition     = module.storage_pessoal.object_lock.anos == 0 && module.storage_pessoal.object_lock.modo == null
    error_message = "O bucket pessoal não tem Object Lock: um documento apagado a pedido do titular não pode ficar dez anos."
  }

  assert {
    condition     = module.storage_pessoal.object_lock.noncurrent_days == 30
    error_message = "As versões apagadas do bucket pessoal expiram ao fim de 30 dias."
  }

  assert {
    condition     = !module.storage_pessoal.replicacao_planeada && module.storage_pessoal.replica_bucket_name == null
    error_message = "O bucket pessoal não replica: uma réplica seria mais uma cópia a purgar."
  }

  assert {
    condition     = module.storage_pessoal.protegido_contra_destruicao
    error_message = "O bucket pessoal também tem prevent_destroy (os documentos em uso não se perdem num plano)."
  }

  # O bucket dos documentos fiscais fica como estava.
  assert {
    condition     = module.storage.object_lock.anos == 10 && output.s3_bucket_name == "gespro-uploads-prod"
    error_message = "O bucket geral mantém o nome e o Object Lock de 10 anos."
  }
}

run "app_chega_ao_bucket_pessoal_com_a_politica_minima" {
  command = plan

  assert {
    condition = alltrue([
      for s in jsondecode(aws_iam_user_policy.app_pessoal.policy).Statement :
      toset(s.Action) == toset(["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]) && s.Resource == ["arn:aws:s3:::gespro-pessoal-prod/tenant/*"]
      if s.Effect == "Allow"
    ]) && length([for s in jsondecode(aws_iam_user_policy.app_pessoal.policy).Statement : s if s.Effect == "Allow"]) == 1
    error_message = "A app só pode Get/Put/DeleteObject em arn:aws:s3:::gespro-pessoal-prod/tenant/*."
  }

  assert {
    condition = anytrue([
      for s in jsondecode(aws_iam_user_policy.app_pessoal.policy).Statement :
      s.Effect == "Deny" && contains(s.Action, "s3:DeleteObjectVersion") && contains(s.Action, "s3:PutLifecycleConfiguration") && contains(s.Resource, "arn:aws:s3:::gespro-pessoal-prod/*")
    ])
    error_message = "A credencial da app nunca apaga versões nem muda o ciclo de vida do bucket pessoal."
  }

  assert {
    condition     = aws_iam_user_policy.app_pessoal.user == aws_iam_user.app.name
    error_message = "A política do bucket pessoal é da mesma credencial da app."
  }

  assert {
    condition     = output.variaveis_railway.S3_PESSOAL_BUCKET == "gespro-pessoal-prod"
    error_message = "As variáveis do Railway dão S3_PESSOAL_BUCKET (o arranque em produção exige-a)."
  }
}

# ------------------------------------------------------------------------------
# 2. Role de emergência para a purga
# ------------------------------------------------------------------------------

run "role_de_purga_com_mfa_e_so_o_necessario" {
  command = plan

  assert {
    condition     = aws_iam_role.purga.name == "gespro-purga-dados-pessoais-prod" && aws_iam_role.purga.max_session_duration == 3600
    error_message = "A role de purga chama-se gespro-purga-dados-pessoais-prod e a sessão dura no máximo 1 hora."
  }

  assert {
    condition = alltrue([
      for s in jsondecode(aws_iam_role.purga.assume_role_policy).Statement :
      s.Condition.Bool["aws:MultiFactorAuthPresent"] == "true" && s.Principal.AWS == "arn:aws:iam::123456789012:root"
    ])
    error_message = "Só identidades da própria conta, e só com MFA, assumem a role de purga."
  }

  assert {
    condition = toset(flatten([
      for s in jsondecode(aws_iam_role_policy.purga.policy).Statement : s.Action if s.Effect == "Allow"
    ])) == toset(["s3:ListBucketVersions", "s3:GetObjectRetention", "s3:DeleteObjectVersion", "s3:BypassGovernanceRetention"])
    error_message = "A role de purga só lista versões, lê a retenção, apaga versões e contorna o GOVERNANCE."
  }

  assert {
    condition = toset(flatten([
      for s in jsondecode(aws_iam_role_policy.purga.policy).Statement : s.Resource if s.Effect == "Allow"
      ])) == toset([
      "arn:aws:s3:::gespro-uploads-prod", "arn:aws:s3:::gespro-uploads-prod-replica", "arn:aws:s3:::gespro-pessoal-prod",
      "arn:aws:s3:::gespro-uploads-prod/tenant/*", "arn:aws:s3:::gespro-uploads-prod-replica/tenant/*", "arn:aws:s3:::gespro-pessoal-prod/tenant/*",
    ])
    error_message = "A role de purga só toca nos três buckets, e nos objectos só sob tenant/."
  }
}

# ------------------------------------------------------------------------------
# 3. Trilho CloudTrail com eventos de dados
# ------------------------------------------------------------------------------

run "trilho_de_eventos_de_dados_dos_tres_buckets" {
  command = plan

  assert {
    condition     = aws_cloudtrail.dados_s3.is_multi_region_trail && aws_cloudtrail.dados_s3.enable_log_file_validation
    error_message = "O trilho é multi-região (a réplica está noutra região) e valida a integridade dos ficheiros."
  }

  assert {
    condition = toset(flatten([
      for sel in aws_cloudtrail.dados_s3.advanced_event_selector : [
        for f in sel.field_selector : f.starts_with if f.field == "resources.ARN"
      ]
    ])) == toset(["arn:aws:s3:::gespro-uploads-prod/", "arn:aws:s3:::gespro-uploads-prod-replica/", "arn:aws:s3:::gespro-pessoal-prod/"])
    error_message = "O trilho cobre os objectos dos três buckets."
  }

  assert {
    condition = alltrue([
      for sel in aws_cloudtrail.dados_s3.advanced_event_selector : anytrue([
        for f in sel.field_selector : f.field == "readOnly" && length(f.equals) == 1 && contains(f.equals, "false")
      ])
    ])
    error_message = "Só escritas (readOnly = false): um apagamento fica, um download não enche o trilho."
  }

  assert {
    condition     = aws_cloudtrail.dados_s3.s3_bucket_name == "gespro-trilho-s3-prod"
    error_message = "O trilho escreve no seu próprio bucket."
  }

  assert {
    condition     = output.trilho_s3.retencao_dias == 1827
    error_message = "Os registos do trilho ficam 5 anos."
  }
}
