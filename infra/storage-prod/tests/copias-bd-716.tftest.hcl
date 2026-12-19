# ==============================================================================
# storage-prod — cópias lógicas das bases fora do Railway (#716). Offline:
#
#   terraform -chdir=infra/storage-prod init -backend=false
#   terraform -chdir=infra/storage-prod test
#
# Trava: bucket com Object Lock GOVERNANCE de 35 dias (ADR-0020 §2), privado e
# protegido contra destruição; e uma credencial que só escreve — nunca apaga,
# nunca encurta a retenção. A volta copiar→restaurar prova-se em
# infra/railway/copia-bd/ensaio-local.sh.
# ==============================================================================

mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

mock_provider "aws" {
  alias = "replica"
}

override_resource {
  target          = aws_s3_bucket.copias_bd
  override_during = plan
  values = {
    id  = "gespro-copias-bd-prod"
    arn = "arn:aws:s3:::gespro-copias-bd-prod"
  }
}

variables {
  aws_region     = "eu-central-1"
  replica_region = "eu-west-1"
  app_origins    = ["https://app.example.com"]
}

run "bucket_com_object_lock_de_35_dias" {
  command = plan

  assert {
    condition     = aws_s3_bucket.copias_bd.object_lock_enabled
    error_message = "O bucket das cópias nasce com Object Lock."
  }

  assert {
    condition = (
      aws_s3_bucket_object_lock_configuration.copias_bd.rule[0].default_retention[0].mode == "GOVERNANCE" &&
      aws_s3_bucket_object_lock_configuration.copias_bd.rule[0].default_retention[0].days == 35
    )
    error_message = "Retenção por omissão GOVERNANCE de 35 dias (ADR-0020 §2)."
  }

  assert {
    condition     = aws_s3_bucket_lifecycle_configuration.copias_bd.rule[0].expiration[0].days == 35
    error_message = "As cópias expiram ao fim da retenção, não antes nem nunca."
  }

  assert {
    condition = (
      aws_s3_bucket_public_access_block.copias_bd.block_public_acls &&
      aws_s3_bucket_public_access_block.copias_bd.block_public_policy &&
      aws_s3_bucket_public_access_block.copias_bd.restrict_public_buckets
    )
    error_message = "O bucket das cópias é privado."
  }

  assert {
    condition     = output.copias_bd.bucket == "gespro-copias-bd-prod" && output.variaveis_railway_copia_bd.COPIAS_S3_BUCKET == "gespro-copias-bd-prod"
    error_message = "O output dá o bucket ao serviço copia-bd do Railway."
  }
}

run "credencial_so_escreve" {
  command = plan

  assert {
    condition = (
      length([for s in jsondecode(aws_iam_user_policy.copias_bd.policy).Statement : s if s.Effect == "Allow"]) == 1 &&
      alltrue([
        for s in jsondecode(aws_iam_user_policy.copias_bd.policy).Statement :
        s.Action == ["s3:PutObject"] && s.Resource == ["arn:aws:s3:::gespro-copias-bd-prod/*"]
        if s.Effect == "Allow"
      ])
    )
    error_message = "A credencial do copia-bd só pode PutObject no bucket das cópias."
  }

  assert {
    condition = anytrue([
      for s in jsondecode(aws_iam_user_policy.copias_bd.policy).Statement :
      s.Effect == "Deny" && contains(s.Action, "s3:DeleteObject") && contains(s.Action, "s3:DeleteObjectVersion") && contains(s.Action, "s3:BypassGovernanceRetention") && contains(s.Action, "s3:PutLifecycleConfiguration")
    ])
    error_message = "A credencial do copia-bd nunca apaga, nunca contorna a retenção nem muda o ciclo de vida."
  }

  assert {
    condition     = aws_iam_user_policy.copias_bd.user == aws_iam_user.copias_bd.name && aws_iam_user.copias_bd.name != aws_iam_user.app.name
    error_message = "A credencial das cópias não é a da app."
  }
}

run "retencao_abaixo_de_35_e_recusada" {
  command = plan

  variables {
    retencao_copias_bd_dias = 7
  }

  expect_failures = [var.retencao_copias_bd_dias]
}
