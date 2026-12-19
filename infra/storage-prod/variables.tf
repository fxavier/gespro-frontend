# Sem omissão de propósito: a região é onde ficam os documentos fiscais
# (ADR-0050 §2 — na UE, a mesma jurisdição que a base de dados). Escolha
# [HUMANO] no primeiro `apply`.
variable "aws_region" {
  description = "Região AWS do bucket dos documentos. Tem de ser uma região da UE (ex.: eu-west-1, eu-central-1) — ADR-0050 §2."
  type        = string

  validation {
    condition     = startswith(var.aws_region, "eu-")
    error_message = "aws_region tem de ser uma região da UE (eu-*): os documentos ficam na mesma jurisdição que a base de dados (ADR-0050 §2)."
  }
}

variable "replica_region" {
  description = "Região AWS da réplica do bucket (ADR-0020 §2). Obrigatória, na UE e diferente de aws_region."
  type        = string

  validation {
    condition     = startswith(var.replica_region, "eu-")
    error_message = "replica_region tem de ser uma região da UE (eu-*), como a principal (ADR-0050 §2)."
  }

  validation {
    condition     = var.replica_region != var.aws_region
    error_message = "replica_region tem de ser diferente de aws_region — uma réplica na mesma região não protege contra a perda da região."
  }
}

variable "retencao_documentos_fiscais_anos" {
  description = "Retenção do Object Lock (GOVERNANCE), em anos. 10 = prazo de conservação de documentos fiscais e contabilísticos (ADR-0015 §4; base em docs/research/mocambique-quadro-legal.md, por confirmar juridicamente)."
  type        = number
  default     = 10

  validation {
    condition     = var.retencao_documentos_fiscais_anos >= 10
    error_message = "Em prod a retenção não pode ser inferior aos 10 anos de conservação fiscal."
  }
}

variable "app_origins" {
  description = "Origens da app (o domínio público do serviço `erp` no Railway, ex.: https://app.gespro.mz) permitidas no CORS do bucket para o upload directo e o download. Nunca wildcard."
  type        = list(string)

  validation {
    condition     = length(var.app_origins) > 0 && alltrue([for o in var.app_origins : startswith(o, "https://") && !strcontains(o, "*")])
    error_message = "app_origins: pelo menos uma origem, todas https:// e sem wildcard."
  }
}

variable "app_prefixos" {
  description = "Prefixos de key onde a app pode ler, escrever e apagar. `tenant/` é o de derivarKey (apps/erp/src/lib/storage/objeto/key.ts)."
  type        = list(string)
  default     = ["tenant/"]

  validation {
    condition     = length(var.app_prefixos) > 0 && alltrue([for p in var.app_prefixos : length(p) > 1 && endswith(p, "/") && !strcontains(p, "*")])
    error_message = "app_prefixos: prefixos não vazios, terminados em / e sem wildcard (um prefixo vazio daria o bucket inteiro)."
  }
}

# ------------------------------------------------------------------------------
# Dados pessoais (#834, ADR-0056)
# ------------------------------------------------------------------------------

variable "retencao_versoes_pessoais_dias" {
  description = "Dias até expirar uma versão apagada ou substituída no bucket dos documentos pessoais (ADR-0056 §2). O tempo de desfazer um engano; não um arquivo."
  type        = number
  default     = 30

  validation {
    condition     = var.retencao_versoes_pessoais_dias >= 1 && var.retencao_versoes_pessoais_dias <= 90
    error_message = "retencao_versoes_pessoais_dias entre 1 e 90: acima disso o bucket pessoal volta a ser um arquivo."
  }
}

variable "retencao_trilho_dias" {
  description = "Dias que os registos do trilho CloudTrail de escritas nos buckets ficam guardados (ADR-0056 §3)."
  type        = number
  default     = 1827

  validation {
    condition     = var.retencao_trilho_dias >= 365
    error_message = "retencao_trilho_dias: pelo menos um ano — é a prova das purgas."
  }
}

# ------------------------------------------------------------------------------
# Cópias lógicas das bases (#716)
# ------------------------------------------------------------------------------

variable "retencao_copias_bd_dias" {
  description = "Dias de Object Lock e de vida de cada cópia lógica das bases (ADR-0020 §2: 35)."
  type        = number
  default     = 35

  validation {
    condition     = var.retencao_copias_bd_dias >= 35 && floor(var.retencao_copias_bd_dias) == var.retencao_copias_bd_dias
    error_message = "retencao_copias_bd_dias: inteiro, pelo menos 35 (ADR-0020 §2)."
  }
}
