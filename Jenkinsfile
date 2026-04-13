pipeline {
    agent { label 'cicd' }

    environment {
        REGISTRY  = 'zen0hub'
        IMAGE     = "${REGISTRY}/${env.JOB_NAME.tokenize('/').dropRight(1).last()}"
        APP_NAME  = "${env.JOB_NAME.tokenize('/').dropRight(1).last().replace('_', '-')}"
        CLUSTER   = 'kl-1'
    }

    stages {

        // ── Build & Push Staging ──────────────────────────────────
        stage('Build & Push Staging') {
            when {
                tag pattern: "v\\d+\\.\\d+\\.\\d+-alpha", comparator: "REGEXP"
            }
            steps {
                container('kaniko') {
                    withCredentials([string(credentialsId: 'dockerhub-credentials', variable: 'DOCKER_TOKEN')]) {
                        sh """
                            mkdir -p /kaniko/.docker
                            echo '{"auths":{"https://index.docker.io/v1/":{"username":"zen0hub","password":"${DOCKER_TOKEN}"}}}' > /kaniko/.docker/config.json
                            /kaniko/executor \
                                --dockerfile Dockerfile \
                                --context . \
                                --build-arg APP_TAG=${TAG_NAME} \
                                --destination ${IMAGE}:${TAG_NAME} \
                                --cache=true \
                                --cache-repo ${IMAGE}/cache
                        """
                    }
                }
            }
        }

        // ── Build & Push Production ───────────────────────────────
        stage('Build & Push Production') {
            when {
                allOf {
                    tag pattern: "v\\d+\\.\\d+\\.\\d+", comparator: "REGEXP"
                    not { tag pattern: "v\\d+\\.\\d+\\.\\d+-.*", comparator: "REGEXP" }
                }
            }
            steps {
                container('kaniko') {
                    withCredentials([string(credentialsId: 'dockerhub-credentials', variable: 'DOCKER_TOKEN')]) {
                        sh """
                            mkdir -p /kaniko/.docker
                            echo '{"auths":{"https://index.docker.io/v1/":{"username":"zen0hub","password":"${DOCKER_TOKEN}"}}}' > /kaniko/.docker/config.json
                            /kaniko/executor \
                                --dockerfile Dockerfile \
                                --context . \
                                --build-arg APP_TAG=${TAG_NAME} \
                                --destination ${IMAGE}:${TAG_NAME} \
                                --destination ${IMAGE}:latest \
                                --cache=true \
                                --cache-repo ${IMAGE}/cache
                        """
                    }
                }
            }
        }

        // ── Create K8s Manifests (first tag only) ─────────────────
        stage('Create Manifests') {
            when {
                anyOf {
                    tag "v0.0.0"
                    tag "v0.0.0-alpha"
                }
            }
            steps {
                script {
                    def repoName = env.JOB_NAME.tokenize('/').dropRight(1).last()
                    def app = repoName.replace('_', '-')
                    def image = "${REGISTRY}/${repoName}"
                    def cluster = env.CLUSTER
                    def domain = "${app}.media-meter.in"
                    def port = '3000'
                    def ingressClass = 'nginx'

                    echo """
                    ┌─────────────────────────────────────┐
                    │  Creating Manifests                   │
                    ├─────────────────────────────────────┤
                    │  App:      ${app}
                    │  Image:    ${image}
                    │  Domain:   ${domain}
                    │  Cluster:  ${cluster}
                    │  Port:     ${port}
                    └─────────────────────────────────────┘
                    """

                    // Clone manifests repo
                    dir('manifests') {
                        git branch: 'main',
                            credentialsId: 'bitbucket-credentials',
                            url: 'git@bitbucket.org:metawhale/manifests-seven-gen-v2.git'

                        def base = "${cluster}/${app}"

                        if (fileExists(base)) {
                            echo "Manifests for ${app} already exist in ${cluster} - skipping"
                            return
                        }

                        // ── Root files ──
                        sh "mkdir -p ${base}"

                        writeFile file: "${base}/namespace.yml", text: """\
apiVersion: v1
kind: Namespace
metadata:
  name: ${app}
"""

                        writeFile file: "${base}/appproj.yml", text: """\
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: ${app}
  namespace: argocd
spec:
  clusterResourceWhitelist:
    - group: "*"
      kind: "*"
  destinations:
    - name: "*"
      namespace: "*"
      server: "*"
  namespaceResourceWhitelist:
    - group: "*"
      kind: "*"
  sourceRepos:
    - "*"
"""

                        writeFile file: "${base}/regcred.yml", text: """\
apiVersion: v1
kind: Secret
metadata:
  name: regcred
type: kubernetes.io/dockerconfigjson
data:
  .dockerconfigjson: e30=
"""

                        writeFile file: "${base}/kustomization.yml", text: """\
resources:
  - namespace.yml
  - regcred.yml
  - appproj.yml
"""

                        // ── Generate per environment ──
                        ['staging', 'production'].each { envName ->
                            def suffix = envName
                            def tag = (envName == 'staging') ? 'v0.0.0-alpha' : 'latest'
                            def replicas = (envName == 'staging') ? '1' : '2'
                            def domainHost = (envName == 'staging') ? "staging-${domain}" : domain
                            def cpuLimit = (envName == 'staging') ? '500m' : '1000m'
                            def memLimit = (envName == 'staging') ? '512Mi' : '1Gi'
                            def allowTags = (envName == 'staging') ? 'regexp:^v[0-9]+.[0-9]+.[0-9]+-alpha$' : 'regexp:^v[0-9]+.[0-9]+.[0-9]+$'

                            sh "mkdir -p ${base}/environments/${envName}"

                            writeFile file: "${base}/environments/${envName}/config.properties", text: "APP_ENV=${envName}\n"

                            writeFile file: "${base}/environments/${envName}/kustomization.yml", text: """\
resources:
  - ../../../../global/base/deploy
  - ../../../../global/base/service
  - ../../../../global/base/ingress
  # - ../../../../global/base/es
  - ../../../../global/base/cert
  # - cors-middleware.yml

commonLabels:
  app: ${app}-${suffix}

namespace: ${app}

nameSuffix: -${suffix}

configMapGenerator:
  - name: base-cm
    env: config.properties

# secretGenerator:
#   - name: ${app}-secret
#     env: secret.properties

generatorOptions:
  disableNameSuffixHash: true

images:
  - name: base-image
    newName: ${image}
    newTag: ${tag}

patches:
  - target:
      group: apps
      version: v1
      kind: Deployment
      name: base-deploy
    patch: |-
      - op: replace
        path: /metadata/name
        value: ${app}-deploy
      - op: add
        path: /spec/replicas
        value: ${replicas}
      - op: replace
        path: /spec/template/spec/containers/0/resources/limits
        value:
          cpu: ${cpuLimit}
          memory: ${memLimit}
      - op: replace
        path: /spec/template/spec/containers/0/ports/0/containerPort
        value: ${port}
      - op: replace
        path: /spec/template/spec/containers/0/envFrom/1/secretRef/name
        value: ${app}-secret-${suffix}

  - target:
      version: v1
      kind: Service
      name: base-svc
    patch: |-
      - op: replace
        path: /metadata/name
        value: ${app}-svc
      - op: replace
        path: /spec/ports/0/port
        value: ${port}

  - target:
      version: v1
      kind: ConfigMap
      name: base-cm
    patch: |-
      - op: replace
        path: /metadata/name
        value: ${app}-cm

  - target:
      group: networking.k8s.io
      version: v1
      kind: Ingress
      name: base-ingress
    patch: |-
      - op: replace
        path: /metadata/name
        value: ${app}-ingress
      - op: replace
        path: /spec/ingressClassName
        value: ${ingressClass}
      - op: replace
        path: /spec/rules/0/host
        value: ${domainHost}
      - op: replace
        path: /spec/rules/0/http/paths/0/backend/service
        value:
          name: ${app}-svc-${suffix}
          port:
            number: ${port}
      - op: add
        path: /spec/tls
        value:
          - hosts:
            - ${domainHost}
      - op: replace
        path: /spec/rules/0/http/paths/0/path
        value: /
      - op: add
        path: /spec/tls/0/secretName
        value: ${app}-acme-cert-key-${suffix}

  - target:
      group: cert-manager.io
      version: v1
      kind: Certificate
      name: base-acme-cert
    patch: |-
      - op: replace
        path: /metadata/name
        value: ${app}-acme-cert
      - op: replace
        path: /spec/secretName
        value: ${app}-acme-cert-key-${suffix}
      - op: add
        path: /spec/dnsNames/-
        value: ${domainHost}
      - op: replace
        path: /spec/issuerRef/name
        value: letsencrypt-prod-cluster-issuer
"""

                            // ── ArgoCD Application ──
                            sh "mkdir -p ${base}/argocd/environments/${envName}"

                            writeFile file: "${base}/argocd/environments/${envName}/kustomization.yml", text: """\
resources:
  - ../../../../../global/base/app

nameSuffix: -${suffix}

patches:
  - target:
      group: argoproj.io
      version: v1alpha1
      kind: Application
      name: base-app
    patch: |-
      - op: replace
        path: /metadata/name
        value: ${app}-app
      - op: replace
        path: /metadata/annotations/argocd-image-updater.argoproj.io~1image-list
        value: alyas=${image}
      - op: replace
        path: /metadata/annotations/argocd-image-updater.argoproj.io~1alyas.allow-tags
        value: "${allowTags}"
      - op: replace
        path: /spec/destination/namespace
        value: ${app}
      - op: replace
        path: /spec/project
        value: ${app}
      - op: replace
        path: /spec/source/path
        value: ${cluster}/${app}/environments/${envName}
"""
                        }

                        // ── Commit & Push ──
                        withCredentials([sshUserPrivateKey(credentialsId: 'bitbucket-credentials', keyFileVariable: 'SSH_KEY')]) {
                            sh """
                                git config user.email "jenkins@seven-gen.com"
                                git config user.name "Jenkins"
                                git remote set-url origin git@bitbucket.org:metawhale/manifests-seven-gen-v2.git
                                export GIT_SSH_COMMAND="ssh -i \${SSH_KEY} -o StrictHostKeyChecking=no"
                                git add ${base}/
                                git commit -m "Add manifests for ${app} in ${cluster} [auto-generated]"
                                git pull --rebase origin main
                                git push origin main
                            """
                        }

                        echo """
                        ┌─────────────────────────────────────┐
                        │  Manifests created and pushed!        │
                        ├─────────────────────────────────────┤
                        │  Path: ${cluster}/${app}/             │
                        │  ArgoCD will sync automatically.     │
                        └─────────────────────────────────────┘
                        """
                    }
                }
            }
        }
    }

    post {
        always {
            cleanWs()
        }
    }
}
