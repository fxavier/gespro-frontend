/**
 * Imagens de contentor partilhadas pelos testes de integração (Testcontainers).
 *
 * MinIO (#614, #662): o repositório `minio/minio` deixou de existir no Docker Hub (a API devolve
 * 404 e o pull dá «pull access denied for minio/minio»), e o `quay.io/minio/minio` também não
 * serve as tags de release. O #614 passou a `pgsty/minio` (compilação de um utilizador do Docker
 * Hub); o #662 trocou-o pela imagem da Chainguard, que é mantida pelo fornecedor, reconstruída a
 * partir do código-fonte e de pull anónimo. Fixada por digest: o plano gratuito só publica
 * `latest`, e é o digest que impede uma reconstrução de mudar a imagem por baixo do teste.
 *
 * A MESMA referência está no `docker-compose.yml` (serviços `minio` e `minio-init`, perfil `full`)
 * — mudar as duas em conjunto. Corre como uid 65532, com `/data` já gravável na imagem, e o mesmo
 * entrypoint (`minio`): o `withCommand(['server', '/data'])` dos testes não muda.
 *
 * Um sítio só: os testes de S3 (#430, #575) importam daqui.
 */
export const IMAGEM_MINIO =
  'cgr.dev/chainguard/minio@sha256:2ef0154c31a4a98c80a338a39776e8797c13068bcfd9313fa77b8de95584fae5';
