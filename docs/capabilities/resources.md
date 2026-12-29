---
title: Resource Organisation
description: "The account, subscription or project everything lives in — and what deleting it takes with it"
area: capabilities
owner: Oleksandr Derechei
tags: [operations, boundaries, resource-management, access-control, cloud]
status: stable
aliases: [accounts, projects, resource hierarchy, tagging, resource group, subscriptions, landing zone, multi-account strategy, blast radius, cloud account structure]
solves: [I was told to use a resource group but this cloud has no such thing, deleting one thing took a dozen other things with it, our bill has one enormous line and nobody can say which team spent it, a test job could reach the production database because everything lives in the same place, we hit a limit nobody knew existed and the launch stalled while we asked for an increase]
asks: [How do I separate production from development in the cloud so permissions and bills do not mix?, What is the AWS equivalent of an Azure subscription or a GCP project for grouping everything we run?, Where do I put all my cloud stuff so it stays tidy and I can see who pays?, "Should we give each team and environment its own AWS account, given per-region quotas and cross-account IAM wiring?"]
---

# Resource Organisation

The containers, hierarchies and labels that clouds give you to organise resources. It shows what each one bounds and what a new boundary costs you. It also shows why one word means two different lifecycles on two clouds.

## What the cloud gives you here
<!--meta block=description-->

Every cloud makes you put each resource inside a container, and one adds a mandatory group inside that. A permission granted on the container reaches everything inside it, so [least privilege](../patterns/security/least-privilege.md) starts with where you draw it. The clouds' containers translate well enough to draw one diagram, but not to port scripts. They differ on whether the group is mandatory and on what a delete takes with it.
## Explained
<!--meta block=explain-->

A resource container is the account, subscription or project that every cloud resource must live inside. It sets your permission blast radius, your bill, and what is deleted along with it. Draw a boundary where a mistake must stop. Always use one per environment, with production alone. Add one per team where teams must not reach each other's data, and one per tenant where a tenant's trouble must stay its own. Choose the layout you will want in two years, because outside Azure a resource rarely moves between containers afterwards.

- **Cross-container work needs explicit wiring** Make a container the product of a template, not a click, so one more costs a pull request.
- **People stop adding optional tags** Reject an untagged resource at creation, not in a monthly report.
- **Quotas count per container and per region** A layout with many small containers usually multiplies increase requests, so check the limits your design needs first.

**Example.** A company has 4 teams and 3 environments, giving 12 containers. It needs a graphics processing unit (GPU) quota increase in 2 regions. With one request for each container and region, that is 12 times 2, or 24 requests, each with a lead time. A layout with one container per environment would need 3 times 2, or 6. The finer layout buys isolation: a team's runaway job exhausts only its own quota. The cost is 18 extra requests, which you file in the quarter before you need the capacity. An Azure quota group can take one request per region instead.

## The capabilities
<!--meta block=capabilities-->

- **Billing and permission boundary** — The container that everything else belongs to. It owns the bill, the identity policies and the quota counters. It isolates by default, but on some clouds a grant on the hierarchy above still reaches inside. Draw the first one around production.
- **Organisational hierarchy** — A tree of containers above the boundary, so one policy reaches many at once. On some clouds one permission grant does too. Put production on its own branch first, and make your template place each new production container there. A new container often starts at the root, where a rule on the branch does not reach it.
- **Mandatory grouping container** — On one cloud, nearly every resource must belong to a group that sits between the boundary and the resource. That group is also the lifecycle unit, so tearing an environment down is a single call. You cannot restore the group after a mistyped delete.
- **Metadata labels** — Key-value pairs on a resource carrying what the hierarchy cannot: owner, environment, cost centre, ticket. They are how you answer what a team or a feature costs.
- **Policy enforcement** — Rules the platform evaluates for you, attached to a node in the hierarchy and inherited downward. They come in two shapes: capping what a principal may do, and constraining what a resource may look like. A rule that denies at creation time leaves nothing to clean up, while a report of what is already wrong costs a remediation project.
- **Quotas and service limits** — Per-container, per-region ceilings on how much of a service you can create. They are the platform's own defence against a [noisy neighbour](../hazards/noisy-neighbour.md) and the limit you meet long before price becomes the constraint.
- **[Infrastructure as code](../comparisons/infrastructure-as-code.md)** — A template in your repository that creates the containers, the policies and the resources. An environment is then a build output instead of somebody's memory. A boundary drawn by hand is a boundary you cannot reproduce or review.
- **[Deployment grouping](../patterns/distributed/routing/deployment-stamp.md)** — Treating one complete copy of the stack as the unit you create, update and throw away. Bind that copy to a container boundary, and you delete a bad environment instead of repairing it in place.
- **Cost attribution and analysis** — Reports that split the bill by container, by hierarchy node and by label. What you can attribute today was decided months ago by the tagging you enforced. The report cannot say which feature an untagged resource serves, and a tag added later does not reach its past usage. That is where [the business](../principles/build-for-business.md) loses the ability to price its own features.
- **Landing zone** — A prepared baseline of hierarchy, guardrail policies and central logging. It gives you a repeatable way to hand a team a container that is already compliant. Build one before many teams ask for an environment, because retrofitting policy onto running containers breaks things people depend on.
- **Globally unique resource identifier** — The string that names one resource unambiguously across the whole provider, often carrying its container, region and type. Every provider's format differs, so anything that parses one — a log pipeline, a policy condition, an asset inventory — is provider-specific by construction.
- **Deletion protection** — An explicit lock that makes a resource or a container refuse to be deleted until someone removes the lock first. Use it where you cannot recover from the delete, as with a production database.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Billing and permission boundary | account | subscription | project | no direct open-source equivalent |
| Hierarchy above the boundary | AWS Organizations, organizational units; they carry policies, not permission grants | management groups | organization, folders | no direct open-source equivalent |
| Mandatory group inside the boundary | none below the account | resource group, for nearly every resource | none below the project | no direct open-source equivalent |
| Metadata labels | tags | tags | labels; Resource Manager tags, which inherit | no direct open-source equivalent |
| Policy enforcement | service control policies, resource control policies, declarative policies, AWS Config | Azure Policy, for resources; deny assignments for principals, through a deployment stack | Organization Policy Service, for resources; IAM deny policies and principal access boundary policies, for principals | Open Policy Agent, Cloud Custodian |
| Quotas and limits | Service Quotas, per account and region | quotas, per subscription and region; quota groups share compute quota | quotas, per project and region | no direct open-source equivalent |
| Native infrastructure as code | AWS CloudFormation, AWS CDK | ARM templates, Bicep | Infrastructure Manager (managed Terraform), successor to Deployment Manager | OpenTofu |
| Cost analysis | AWS Cost Explorer | Microsoft Cost Management | Cloud Billing reports | OpenCost, for Kubernetes |
| Third-party infrastructure as code | Terraform | Terraform | Terraform | OpenTofu, Pulumi |
| Deployment grouping | AWS CloudFormation stack | deployment stack | Infrastructure Manager deployment | Pulumi stack |
| Landing zone tooling | AWS Control Tower | Azure landing zones, a reference design with templates | enterprise foundations blueprint, a reference rather than a managed service | Landing Zone Accelerator on AWS; Cloud Foundation Fabric, for Google Cloud |
| Resource identifier | Amazon Resource Name (ARN) | resource ID path under the subscription | full resource name, which starts with the service name | no direct open-source equivalent |
| Lock against deletion | no generic lock — per-service protection or a deny policy | resource lock, on a subscription, resource group or resource | project lien, for the project only; per-service protection for resources | no direct open-source equivalent |

## Choosing between them
<!--meta block=choosing-->

Start with one container per environment, with production alone in its own. A test job then has no path to customer data unless someone grants one across the boundary. Go finer only where the isolation is worth the connections that you must then build and maintain between containers.

| If you need… | Choose | Because |
| --- | --- | --- |
| Production kept away from everything else | A container per environment | A test identity holds no grant in production unless someone writes one there, or on the hierarchy above on Azure and Google Cloud |
| One team's incident to leave the others working | A container per team or per tenant | Each container has its own permissions and quotas, so one team's fault or runaway job stays in its own container. This is a [bulkhead](../patterns/distributed/resilience/bulkhead.md) at the widest scope the cloud offers |
| A rule that applies to containers you have not created yet | A policy at a hierarchy node, not on the resource | Every container under that node inherits the rule. Set it at the root, or have your template place each new container under the node |
| To know what a feature costs | Tags required at creation time | The report cannot say which feature an untagged resource serves, and a tag added later does not reach its past usage |
| To hand a new team a compliant environment this week | A landing zone template | Reproducible from a repository; the alternative is one person's memory of the last one |
| To throw a bad environment away rather than repair it | One container per long-lived deployment stamp | Deleting a container is a supported operation; repairing a half-broken one by hand is not. Closed containers still count against your limit |
| A shared service many teams reach | Its own container, with explicit grants | Cross-container access becomes a decision you can review instead of a side effect of everything living together |

Every boundary you add costs work. Networking, shared services, log aggregation and any query that spans containers all need wiring that one container gives you free. Quotas are counted per container, so by default twenty containers need twenty separate increase requests. An AWS quota request template or an Azure quota group cuts part of that work.

To keep that work small, do not let a person create a container by hand. Put its creation, its policies and its baseline in the same template as everything else, and one more container costs a pull request. Skip that step and you get the opposite failure: one enormous container full of resources nobody can attribute. It has [no clear structure](../hazards/big-ball-of-mud.md) and no owner.

The number of containers is limited too. A closed AWS account counts against the limit for 90 days, and a deleted Google Cloud project counts for 30. On Azure, check the limit for your agreement type. AWS also caps how many accounts you close in 30 days. Put a short-lived stamp inside an existing container instead. Use a CloudFormation stack on AWS, a resource group on Azure, or an Infrastructure Manager deployment on Google Cloud.

Moving rules differ per cloud. Azure moves many resource types between resource groups and subscriptions, with restrictions that vary by type. Google Cloud moves a project between folders but generally not a resource between projects. AWS moves an account between organizational units, but only a few resource types, such as an Elastic IP address, between accounts. So on AWS and Google Cloud, and for Azure types that cannot move, the migration plan is [blue-green](../patterns/distributed/routing/blue-green-deployment.md). Build the new container from the template, move the data, shift traffic, delete the old. That plan only exists if the template does.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One container per environment, production alone** — You put dev, staging and production each in its own account, subscription or project. A bad permission grant in staging stops at the staging wall. Deleting the staging container takes only staging with it, so a cleanup script run against staging has no path to production.
- **Containers stamped from a template** — You create every container from a template, not a click. A fifth team needs dev, staging and production. One pull request adds it to the list of teams. The template then creates three containers with the same policies, logging and network links as the other twelve.
- **Tags enforced at creation** — You reject any resource that arrives without its owner and cost tags. On AWS you also activate each key as a cost allocation tag on day one, because a backfill reaches back only 12 months. People stop adding optional tags, and a monthly report only counts resources nobody can claim.
- **Quota asked a quarter ahead** — A company with 4 teams and 3 environments runs 12 containers. A GPU quota increase in 2 regions means 24 requests if you file one per container, each with a lead time. You file them in the quarter before you need the capacity, so the finer layout keeps its isolation without delaying the launch.

### Bad
<!--meta polarity=bad-->

- **One shared container for everything** — Four teams run dev, staging and production in one AWS account. No wall stops a grant from crossing team or environment lines, so one over-broad role or leaked admin credential reaches all data. One wrong script inside it takes production down with staging.
- **Layout for today, move resources later** — You start with one container for two teams and plan to split it when there are six. On AWS and Google Cloud a resource rarely moves between containers, so the split becomes a blue-green rebuild.
- **Porting a clean-up script on the name** — You copy a script that deletes an AWS resource group to Azure, because the name matches. On AWS it removed a saved tag query and nothing else. On Azure it deletes every resource inside the group.

## Use cases
<!--meta block=usecases-->

- **Keeping production out of reach of test work** — Your developers need broad rights in dev and none in production. A container per environment makes that a boundary rather than a policy you must keep correct by hand.
- **Teams that must not read each other's data** — The payroll team and the marketing team hold data that must stay apart. With a container per team, a grant on one team's container does not reach the other.
- **Isolating tenants from each other** — You serve 20 large tenants, and one tenant's load must not starve the rest. A container per tenant gives each its own quota. Raise the container limit first: an AWS organization starts with at most 10 accounts. For thousands of small tenants, share containers and limit each tenant in the application.
- **Splitting the cloud bill by owner** — Finance wants cost per team or product. Every cloud's container splits the bill by construction, so drawing containers along owner lines gives the split before any tag is read. For a split finer than an AWS account, activate cost allocation tags too.
- **Drawing one diagram across AWS, Azure and Google Cloud** — You run on more than one cloud and need a shared picture. Account, subscription and project map well enough for one diagram. Rewrite scripts and ID parsers per cloud, because deletion cascades and identifier shapes differ.

## What does not port
<!--meta block=portability-->

- **Resource group is one word for two lifecycles**: deleting an Azure resource group deletes every resource inside it. Deleting an AWS resource group deletes no resource, because there it is a saved query over tags or over a CloudFormation stack. Never port a clean-up script between them only because the names match.
- **Azure demands a group inside the boundary, the others have none**: nearly every Azure resource belongs to exactly one resource group that must exist first. AWS resources sit directly in the account, and Google Cloud resources directly in the project. A template moved off Azure carries a grouping decision that AWS and Google Cloud have nowhere to put. A template moved onto Azure lacks that decision for each resource.
- **Tag casing flips between clouds**: AWS treats tag keys and values as case-sensitive. Azure treats tag names as case-insensitive for operations, while values stay case-sensitive. Google Cloud labels must be lowercase. Google Cloud rejects a label key called Environment, because of its capital letter. Once you rename the key, a cost report that still uses the old casing shows zero, with no error.
- **Quotas are per container, per region, and asked for differently everywhere**: splitting into many containers usually multiplies the increases you must request. An AWS request template files up to 10 chosen increases, for new accounts only. An Azure quota group takes one request and shares it across subscriptions, for infrastructure compute quota only. Once you enable them, two tools ask by themselves for supported quotas as usage nears the limit. They are AWS Service Quotas in Notify and Auto-Adjust mode, and the Google Cloud quota adjuster, which also needs enough usage history. Any request can be refused, so file early.
- **A cost split finer than the boundary needs tags**: AWS accounts, Azure resource groups and Google Cloud projects split the bill by construction. AWS has no group below the account, so a finer split needs tags. On AWS, a tag key does nothing for cost reports until you activate it as a cost allocation tag. A backfill activates the key for at most the previous 12 months. It adds no tag to past usage, so costs from before the resource had the tag stay untagged.
- **Inheritance covers a different object on each cloud**: Azure Policy can copy a tag from the resource group onto resources that lack it. A setting in Microsoft Cost Management can instead add group and subscription tags to usage records. It covers three contract types: Enterprise Agreement, Microsoft Customer Agreement and Microsoft Partner Agreement. An AWS resource takes no tag from its organizational unit or account. AWS cost reports differ: activate an account tag for cost allocation, and all usage in that account carries it. On Google Cloud, the object that inherits down the hierarchy is a Resource Manager tag. That is a different feature from a label, with its own API and permissions. A tagging strategy that assumes one cloud's inheritance on another produces a bill you cannot split.
- **Identifier formats differ on every cloud**: an Amazon Resource Name (ARN), an Azure resource ID path and a Google full resource name differ in shape. They differ in which segments carry the container and region. They also differ in how the container is named. An AWS account is a number you are given. An Azure subscription is a globally unique identifier (GUID). A Google Cloud project ID is a string you choose that must be unique across every customer and can never be changed. Anything that parses or generates one is rewritten per cloud, not ported.
- **Preventive policy is expressed against different things**: Azure Policy and Google's organization policies constrain what a resource may be and can refuse the creation outright. AWS service control policies cap what a principal may do, and refuse a resource shape only through request conditions such as region or tag. On Google Cloud, IAM deny policies and principal access boundary policies also cap principals, for the permissions they support. AWS declarative policies refuse some configurations up front. Control Tower proactive controls do so only in CloudFormation deployments, and AWS Config reports the rest afterwards. Porting a guardrail means restating the intent in the other shape. A control with no preventive equivalent there becomes only a report after the fact.
- **Each cloud gives a different time to undo a delete**: you can reopen a closed AWS account for 90 days. After that, AWS deletes its content. A cancelled Azure subscription is deleted after 90 days, and its data can go from day 30. You can restore a deleted Google Cloud project for 30 days, but Cloud Storage can delete buckets much sooner. You cannot restore a deleted Azure resource group. Back up what you must keep first.

## Patterns it implements
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Design for Operations](../principles/design-for-operations.md) — Hierarchy, tags and policy are the surfaces operators actually work through.
- [Least Privilege](../patterns/security/least-privilege.md) — A grant on an account or project reaches everything inside it. On Azure and Google Cloud, one on the hierarchy above reaches many.
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — A container per team or tenant is a bulkhead at the widest scope: quotas and blast radius stop at the wall.
- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — Bind each long-lived stamp to its own container, so throwing a bad copy away is deleting it.
- [Blue-Green Deployment](../patterns/distributed/routing/blue-green-deployment.md) — Outside Azure a resource rarely moves between containers, so a move is a blue-green rebuild from the template.

**Generalizes**

- [Infrastructure as Code](../comparisons/infrastructure-as-code.md) — Which product writes the template that creates these containers and their policies.

**Prevents**

- [Noisy Neighbour](../hazards/noisy-neighbour.md) — An account or project boundary is the blast radius; quotas per boundary are what stop one tenant starving another.

**Implements**

- [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) — One account, subscription or project per tenant gives each its own permissions, bill and quotas.
- [Authorization Enforcer (RBAC)](../patterns/security/authorization-enforcer.md) — Policy rules are evaluated centrally, and a rule in deny mode refuses a forbidden resource before it is created.

<!-- relationships:end -->
