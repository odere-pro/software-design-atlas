---
title: Infrastructure as Code
description: "Terraform, OpenTofu, Pulumi, Ansible and the cloud's own templates — provisioning or configuring decides it"
area: comparisons
owner: Oleksandr Derechei
tags: [operations, maintainability, cloud]
status: stable
aliases: [Terraform, OpenTofu, Pulumi, Ansible, IaC, CloudFormation, Bicep, ARM templates, Terraform alternative, configuration management]
solves: [I cannot tell whether to describe infrastructure in a config language or a real programming language, our infrastructure tool changed its license and we need a fully open-source replacement, I cannot tell whether to create cloud resources or to configure machines with the same tool, our cloud's own templates cannot describe the second cloud we just adopted, nobody can review our infrastructure changes because they are written as a program]
asks: ["How do I choose a tool for creating servers, networks and databases from files kept in version control?", "Which tools let a team declare its cloud setup in text files, and how do they differ?", What should I use to set up all my servers from a file instead of clicking around a website?, "Terraform or Pulumi for a platform team that needs remote state locking, drift detection and many provider plugins?"]
---

# Infrastructure as Code

Four different approaches to describing infrastructure in a file. One is a declarative language with a state file, and one is the same model in a programming language you already use. The others are an agentless tool that configures machines rather than creating them, and the templates that AWS and Azure ship for free.

## The decision
<!--meta block=description-->

This page compares Terraform, OpenTofu, Pulumi, Ansible and the cloud's own templates, which all describe infrastructure in files. Provisioning creates resources; configuration management sets up machines that exist. That split decides most of the choice. The other differences are smaller: the language, who operates the state file (the record of what the tool made), and the license. Terraform's 2023 move to the Business Source License created OpenTofu.
## Explained
<!--meta block=explain-->

Infrastructure as code means you write down the servers, networks and databases you want in files, and a tool makes the real world match them. First settle which of two jobs you are doing. Provisioning creates resources that do not exist yet. Most of these tools keep a record of what they made, called state. Before a plan, Terraform and OpenTofu read the live resources by default, so manual changes to them show up. Pulumi and CloudFormation check the live resources only if you ask. Configuration management changes the contents of machines that already exist, such as packages and files. For a small estate on AWS or Azure alone, use that cloud's own templates. Otherwise choose a declarative provisioning tool, mainly for its large set of provider plugins. Between Terraform and OpenTofu choose on license and state encryption. Terraform moved to a source-available license in 2023. OpenTofu is its open fork and can encrypt the state file itself; Terraform leaves that to the place where you store it. Choose a general-purpose language only when your reviewers are programmers.

- **State can hold secrets, and concurrent runs can corrupt it.** Store it durably, lock it and treat the whole file as a secret.
- **Configuration management is not a provisioner.** It keeps no record of what it made, so a resource you delete from the file is never removed.

**Example.** Two pipeline runs start 30 seconds apart. Each reads the state, sees no database, and plans to create one under a generated name. Without a lock, both apply and you own 2 databases. One is orphaned from the state and bills 300 dollars a month, illustrative, until someone finds it. If the name is fixed and must be unique, the second create fails instead. With locked remote state, the second run is refused the lock and stops. A lock timeout or a queuing pipeline makes it wait instead, and it then plans 0 additions. The cost is that a crashed run can leave the lock held, so you also need someone permitted to release it.

## The contenders
<!--meta block=contenders-->

- **Terraform** — The declarative baseline, from HashiCorp, now part of International Business Machines (IBM). You describe resources in its own configuration language. A plan refreshes the recorded state from the live resources and shows the difference, manual changes to them included; an apply makes the change. Its large set of providers is the main reason to pick it over a cloud's own templates; OpenTofu and Pulumi can use them too. Since 2023 its license is the Business Source License, which is not open source by the Open Source Initiative (OSI) definition. You cannot sell it as a hosted or embedded product that competes with IBM's own. Rent the workflow as HashiCorp Cloud Platform (HCP) Terraform, run its self-hosted edition, Terraform Enterprise, or build your own pipeline.
- **OpenTofu** — The Linux Foundation fork of the last Mozilla-Public-Licensed Terraform release, created in response to that license change. It reads the same configuration language and the same providers, so adoption is largely a matter of changing the binary. The two are diverging: in December 2026, OpenTofu 1.13 can encrypt its own state and accepts a variable in `prevent_destroy`, and Terraform 1.17 does neither. Once you use such a feature, going back means rewriting that code and decrypting the state first. Spacelift and Scalr sell a managed workflow for it. Choose it when the license decides, or when the tool itself must encrypt the state file.
- **Pulumi** — The same declarative model in a general-purpose language, such as TypeScript, Python, Go, C# or Java. Infrastructure is then ordinary code, with the tests, types and packages that come with it. For reviewers who do not program, it also takes YAML and, since August 2026, Terraform's configuration language. It keeps state, encrypts in it the values you mark as secret, and shows a preview. That preview misses changes made by hand unless you refresh first. Its owner, Pulumi Corporation, runs Pulumi Cloud, the default state backend, whose free plan covers one user. You can keep state in your own object storage instead, but running Pulumi Cloud yourself needs its Enterprise plan.
- **Ansible** — A different job, included because people compare it to the others. Agentless configuration management from Red Hat under GPL-3.0: it connects over Secure Shell (SSH) or WinRM and runs tasks against machines that already exist. Red Hat sells the supported product, Ansible Automation Platform, by subscription. You run it yourself or rent it managed on AWS or Azure; on AWS you still run the nodes that execute the tasks. It keeps no state file: it inspects each machine and changes it to match the playbook. It can create cloud resources through modules, but with no record of past runs, a resource you remove from the playbook is never deleted.
- **The cloud's own templates** — AWS CloudFormation, Azure Resource Manager templates and Bicep are free for the provider's own resources, and the provider supports them. CloudFormation keeps state for you in the stack. Its preview, the change set, misses changes made by hand unless you ask for a drift-aware one. Resource Manager and Bicep deployments keep no state: they compare the template with live resources, and by default leave in place what you remove. A deployment stack deletes it only if you set the stack to delete, because the default is to detach. AWS Cloud Development Kit (CDK) generates CloudFormation from TypeScript, Python, Java, C# or Go. All of these describe one cloud only. Bicep and Resource Manager take a new resource type as soon as its Azure provider ships it; CloudFormation waits until AWS adds it. Google Cloud's Infrastructure Manager is Terraform rented as a managed service, not a Google-only language.

## How they compare
<!--meta block=matrix-->

| Criterion | Terraform / OpenTofu | Pulumi | Ansible | Cloud-native templates |
| --- | --- | --- | --- | --- |
| Primary job | provision resources | provision resources | configure existing machines | provision resources |
| Description is written in | a purpose-built configuration language | TypeScript, Python, Go, C# or Java; also YAML or Terraform's language | YAML playbooks | YAML or JSON, Bicep on Azure, or a general-purpose language through AWS CDK |
| Keeps a state file you operate | yes — store, lock and protect it, or rent a managed workflow | yes, unless Pulumi Cloud keeps it for you | no | no — CloudFormation keeps it; Resource Manager and Bicep keep none, so removed resources stay by default; a deployment stack set to delete removes them |
| Works across clouds | yes | yes | yes | one cloud only |
| License | Business Source License from 2023 (Terraform); Mozilla Public License (OpenTofu) | Apache-2.0 | GPL-3.0 | proprietary services, free for the provider's own resources; the Bicep language and CLI are MIT |
| Reviewability of a change | high — the plan is the diff, manual changes included | high — the preview is the diff, with manual changes only after a refresh; source in a programming language needs programmers | partial — check mode previews tasks whose modules support it; nothing shows a resource you removed | high — the what-if result (Azure) or change set (AWS; drift-aware to show manual changes) is the diff |
| Support for a brand-new service | provider maintainers add it; timing varies by cloud and service | native providers, or bridged Terraform providers; a bridged one can lag its source | a module must add it; timing varies by cloud | Bicep and Resource Manager take it as soon as the Azure resource provider ships it; CloudFormation takes it once AWS adds it, on its own schedule |
| Testing story | built-in `terraform test` / `tofu test` with plan assertions; from 1.17, Terraform can also check a plan against your policies, with a separate policy plugin | unit tests in a programming language; YAML and Terraform's language get integration tests only; policy packs can check a preview | check mode, where a module supports it, and a second run that should change nothing | change-set or what-if preview; AWS CDK adds unit tests of the template |
| Skill it demands | one more configuration language to learn | the language plus the cloud model | operating-system administration | deep knowledge of one provider |

## Choosing
<!--meta block=choosing-->

Consider the simplest option first: the cloud's own templates. They suit you if you are on AWS or Azure alone, expect to stay and run a small estate. On Google Cloud the managed option is Terraform itself. They cost nothing, need no state file operated by you, and the people who run the services support them. Teams leave them when they add a second cloud or, on AWS, wait too long for CloudFormation to support a new service.

Otherwise Terraform or OpenTofu is the default. Choose them instead of the cloud's own templates for their large set of providers. Choose them instead of Pulumi for one small configuration language, because a Pulumi program can need a programmer to review it. Nearly everything you will manage already has a provider. That includes things outside the cloud, like DNS registrars, identity providers and monitoring backends. Pick OpenTofu when you need an OSI open-source license, or when the tool itself must encrypt the state file. Pick Terraform when you need neither and want HashiCorp's managed workflow. That workflow, HCP Terraform, is one more service that can stop: HashiCorp suspended it from 9 to 15 December 2026 after it found unauthorized access.

Choose Pulumi, the programming-language option, when a program must generate the infrastructure. One case is many near-identical environments generated from a specification. Another is a platform team publishing reusable components as versioned packages that other teams consume as libraries. Do not write in a programming language if your reviewers are not programmers: a review they can follow is worth more than expressive source. Configuration languages such as Configure Unify Execute (CUE), Dhall and Jsonnet only generate input for these tools. Choose one when the problem is too many similar templates.

Choose Ansible, the configuration-management tool, when what you are changing is inside a machine you already have. It also suits anything with no API — an appliance, a legacy server, a network device reachable only over SSH. Do not make it your provisioner. Check mode previews only what each module supports: it usually skips a `command` task, and a module without support reports nothing. A resource you remove from the playbook is never deleted, and nothing reports it. Puppet, Chef and Salt do the same job but have no column, because they normally need an agent on each machine. Their source is Apache-2.0, but the official builds of Chef and Puppet need a commercial license in production.

The two kinds of tool work together: provision the machine with one, configure its contents with the other. Avoid configuring running machines where you can. Build an immutable image ([containerization](../patterns/distributed/coordination/containerization.md)) and replace instances instead of changing them. That removes the drift that configuration management exists to correct. On container platforms the image already holds the packages and files, so only the cluster is left to provision. A platform team already on Kubernetes can provision cloud resources from the cluster with Crossplane. This Cloud Native Computing Foundation project reconciles continuously instead of running plan and apply.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Locked remote state behind the pipeline.** — Two pipeline runs start 30 seconds apart. The second is refused the lock and stops, or waits on it with a lock timeout. Once it runs, it reads the state the first wrote and plans 0 additions, so you never get a duplicate database. Name someone permitted to release the lock, because a crashed run leaves it held and blocks every later apply.
- **The cloud's own templates for a small team on one cloud.** — You run four services and one database on AWS and expect to stay. Use CloudFormation: it costs nothing and you run no state file. Move to Terraform, OpenTofu or Pulumi once you add a second cloud or CloudFormation lags behind a service you need.
- **One definition stamped per tenant or region.** — You write a web service and its database once in Terraform. You apply that definition for 12 tenants, each with its own state. Copies built from the same definition and inputs match. You create each new [deployment stamp](../patterns/distributed/routing/deployment-stamp.md) by running apply again, not by building it by hand. Changes made by hand outside the tool can still make one copy differ.
- **Choosing between Terraform and OpenTofu on license and encryption.** — Your company allows only OSI open-source licenses. Your state holds database passwords, and your security rules say that the tool itself must encrypt the file. Both rules point to OpenTofu. Try it on one small stack before you switch, because the two tools have diverged.

### Bad
<!--meta polarity=bad-->

- **Configuration management used as the provisioner.** — You create 3 networks and 2 databases with Ansible, which records no state. A database you delete from the playbook keeps running and billing, and nothing tells you what it made last time.
- **Two runs applying against unlocked state.** — Two pipeline runs start 30 seconds apart, both read the state, and both see no database. The tool generates the name, so both apply and you own 2 databases. One is orphaned from the state and bills 300 dollars a month, illustrative, until someone finds it.
- **State kept as a plain file with no protection.** — The state holds the attribute values of everything the tool made. That includes secrets, unless you mark them as secret in Pulumi, encrypt the state with OpenTofu, or use write-only arguments in Terraform or OpenTofu. Committed to a repository, it leaks secrets such as a database password to every reader. Kept on one machine, it can be lost, and the tool forgets what it owns.
- **A general-purpose language for reviewers who are not programmers.** — The platform team writes 150 resources in TypeScript with Pulumi. The network engineers who approve changes cannot follow its loops and functions. Changes are then likely to pass review unread, which removes the check that code review was supposed to add.

## Use cases
<!--meta block=usecases-->

- **A new environment per tenant or region.** — Define the stack once and apply it per copy, so each [deployment stamp](../patterns/distributed/routing/deployment-stamp.md) matches the last. Use Terraform, OpenTofu or your cloud's own templates when the copies differ in a few input values. Use Pulumi when a program must generate them from a specification.
- **Accounts and projects your workloads live in.** — Each new team gets its own account, subscription or project, with the same guardrails. Write them in your cloud's own templates on AWS or Azure alone, and in Terraform or OpenTofu otherwise. That puts the [resource organisation](../capabilities/resources.md) under the same review as the workloads.
- **Several clouds or many provider services.** — One cloud's templates stop covering what you run. Choose Terraform or OpenTofu by default for their large set of provider plugins, which Pulumi can use too. Store the state durably and locked.
- **Packages and files on machines that already exist.** — You change the contents of running machines, or a legacy server reachable only over SSH. Use Ansible: it inspects each machine and brings it into line.
- **A shared pipeline that applies changes.** — More than one run can start at once. Put state in locked remote storage so a second run is refused the lock, or waits with a lock timeout, instead of racing the first. The Amazon S3 backend does not lock by default: set use_lockfile.
- **A tool choice after the 2023 license change.** — Pick OpenTofu for an OSI open-source license, or when the tool itself must encrypt the state. Pick Terraform when you need neither and want the vendor's managed workflow, HCP Terraform.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Containerization](../patterns/distributed/coordination/containerization.md) — Build an immutable image and replace instances instead of changing them, so only the cluster is left to provision

**Specializes**

- [Resource Organisation](../capabilities/resources.md) — The product decision inside the capability that provisions and governs accounts

**Implements**

- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — Stamping an identical environment per tenant or region is the thing these tools exist to make repeatable

<!-- relationships:end -->
