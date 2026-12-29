---
title: Identity & Access
description: "Staff, workloads and customers are three identity problems, and customers need their own product"
area: capabilities
owner: Oleksandr Derechei
tags: [security, access-control, authentication, boundaries, cloud]
status: stable
aliases: [IAM, access management, single sign-on, SSO, workload identity, CIAM, authentication and authorization]
solves: [I know the AWS name for this identity service but not what Azure or Google Cloud calls it, our production database password sits in a config file and nobody knows who has copied it, customers live in the same directory as our employees and the admin work is out of hand, a contractor still has admin six months after the project ended, the access keys our deployment pipeline uses have never been rotated]
asks: [How do I let shoppers sign in to my product without adding them to the staff directory?, What is the category of cloud service that decides who is calling and what they are allowed to do?, How do I let people log in to my app and control what each one can do?, "Which managed services on AWS, Azure and Google Cloud give pods short-lived tokens instead of static keys?"]
---

# Identity & Access

The three identity problems, the product or platform feature for each, and the engine that decides what any caller may do.

## What the cloud gives you here
<!--meta block=description-->

The word identity covers three problems: your staff signing in, your workloads calling each other's APIs, and your customers signing in to your product. Every cloud sells a separate product for customers, while workload identity comes with the platform. Mixing the first and the third is the costly mistake. Putting customers in the staff directory works at a thousand users and becomes a migration at a million.

## Explained
<!--meta block=explain-->

Identity services decide who is calling and what they may do, based on proven identity and not on the network of the call. Name which of the three problems you have first, because the wrong product is costly to leave. Put customers in a consumer identity product from the first user, since a staff directory assumes an administrator creates every account.

- **Central identity concentrates failure** Decide before an outage whether live sessions survive one, and cache the keys that check tokens.
- **Short-lived credentials add renewal work** Every client needs a renewal step, so set lifetime by how fast you must cut someone off.
- **Permissions pile up** Few teams remove old ones, so make grants expire by default.
- **Customer accounts are the hardest to move** Key users by your own ID; store the provider's subject identifier, its stable per-user ID, beside it.

**Example.** Your product has 1 million customers and 30 million orders. Version one stores the provider's subject ID on every order. The new provider issues its own IDs, so a move rewrites 31 million rows. Version two gives each customer your own ID, and a mapping table holds one row per customer linking it to the provider's ID. A move now rewrites 1 million mapping rows and touches no order. The cost is one extra table you must keep in step with the provider, plus one more lookup at sign-in.

## The capabilities
<!--meta block=capabilities-->

- **[Workforce directory and single sign-on](../patterns/distributed/coordination/federated-identity.md)** — The record of your employees and contractors. It gives them one sign-in for every console, command-line interface (CLI) and internal application. Disabling the account stops new sign-ins to all of them. Sessions and tokens already issued can work until they expire, so offboarding must end those too.
- **[Resource authorization engine](../patterns/security/authorization-enforcer.md)** — The evaluator that decides whether an identity can take an action on a resource. It reads policies you attach to identities, to groups, or to the resources themselves. Every control-plane call passes through it, so one grant that is too broad opens many resources at once.
- **[Sign-in verification and multi-factor](../patterns/security/authentication-enforcer.md)** — Proving the human is the one the account claims, with a password plus a second factor bound to a device. Require a phishing-resistant factor, such as a hardware security key, first on accounts that can change the authorization rules. Those are the accounts an attacker wants.
- **Conditional access** — Policy that reads the context of a sign-in: device state, location and what is being requested. It then demands more proof or refuses outright. Routine sign-ins stay light, and risky ones meet the stronger check.
- **Workload identity attached to compute** — A name your running code carries because the platform attached it to the machine, container or function. No key goes into the image, and turning this on usually takes only a configuration change.
- **Short-lived credential issuance** — A token service that turns a proven identity into a credential that expires on its own. The default lifetime is often about an hour, and one platform caches some tokens for about a day. Check both numbers, because a leaked credential usually works until it expires.
- **Workload identity federation from outside** — Lets a workload already authenticated elsewhere swap that proof for a credential here. Elsewhere means another cloud, your own cluster or a CI (continuous integration) runner. No long-lived cloud key is stored on either side, so a deployment pipeline needs no permanent access key.
- **Customer and consumer identity** — A separate product for the people who buy from you. It covers self-service sign-up, password reset, social and enterprise login, and a user store sized for millions. Keep it out of the workforce directory, which differs in who creates an account and in how it is billed.
- **[Just-in-time privilege elevation](../patterns/security/least-privilege.md)** — A grant that arrives on request, carries an approval, and removes itself on a timer. A permanent admin grant usually stays long after the need for it ends.
- **Secrets and key management** — One store for the credentials no identity can replace: third-party API tokens, signing keys and passwords for older software. The workload identity opens the store, so your code holds no password for it. Some providers do not log reads until you turn that on, so do it before the first secret goes in.
- **Certificate management** — Issuing and renewing the Transport Layer Security (TLS) certificates on your public endpoints. A private authority does the same for the certificates your services present to each other. Automatic renewal matters because an expired certificate is an outage.
- **[Control-plane audit trail](../patterns/security/secure-logger.md)** — A record of administrative changes: who, what, when, and from where. Some providers leave administrative reads out by default. Check the default retention on the first day, because a problem is often found after the records have expired.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Workforce directory and single sign-on | AWS IAM Identity Center | Microsoft Entra ID | Cloud Identity | [Keycloak](../comparisons/identity-providers.md) |
| Resource authorization engine | AWS IAM | Azure RBAC | Cloud IAM | Open Policy Agent, OpenFGA |
| Workload identity attached to compute | IAM role, via instance profile or task role | managed identity | service account | SPIFFE/SPIRE |
| Short-lived credential issuance | AWS STS | Microsoft Entra ID access tokens | Service Account Credentials API; Security Token Service for federated tokens | OpenBao |
| Workload identity federation from outside | IAM OIDC or SAML provider with AssumeRoleWithWebIdentity or AssumeRoleWithSAML; IAM Roles Anywhere | workload identity federation | Workload Identity Federation | SPIFFE/SPIRE |
| Workload identity for Kubernetes | EKS Pod Identity; IAM roles for service accounts | Microsoft Entra Workload ID | Workload Identity Federation for GKE | SPIFFE/SPIRE |
| Customer and consumer identity | Amazon Cognito | Microsoft Entra External ID | Identity Platform | Keycloak, Authentik |
| Sign-in verification and multi-factor | MFA in IAM; MFA in IAM Identity Center, except with an external identity provider | Microsoft Entra multifactor authentication | 2-Step Verification in Cloud Identity | Keycloak, with OTP and WebAuthn |
| Conditional and context-aware access | AWS Verified Access, for applications; IAM policy conditions, where `aws:MultiFactorAuthPresent` is absent for federated users | Microsoft Entra Conditional Access | Context-Aware Access | Pomerium; Keycloak conditional authentication flows |
| Just-in-time privilege elevation | partner tools for account roles; Systems Manager just-in-time node access, for nodes only | Microsoft Entra Privileged Identity Management | Privileged Access Manager | TEAM, for AWS IAM Identity Center; JIT Groups, for Google Cloud |
| Guardrails above the account boundary | AWS Organizations service control policies, for principals; resource control policies, for access to resources | management groups with Azure Policy, for resources | IAM deny policies and principal access boundary policies, for principals; organization policy constraints, for resources | Open Policy Agent, as a check on Terraform plans |
| Secrets and key management | AWS Secrets Manager; AWS KMS | Azure Key Vault; Managed HSM | Secret Manager; Cloud KMS | OpenBao |
| Hardware security module | AWS CloudHSM | Azure Cloud HSM | Cloud HSM | SoftHSM, in software only, for tests |
| Certificate management, public and private | AWS Certificate Manager; AWS Private CA | Azure Key Vault certificates; Microsoft Cloud PKI as private CA, for Intune-managed devices only | Certificate Manager; Certificate Authority Service | cert-manager with Let's Encrypt; step-ca |
| Control-plane audit trail | AWS CloudTrail | Azure activity log; Microsoft Entra audit logs, for directory changes | Cloud Audit Logs | no direct open-source equivalent |
| Managed Active Directory | AWS Directory Service for Microsoft Active Directory | Microsoft Entra Domain Services | Managed Service for Microsoft Active Directory | Samba Active Directory |
| Delegated access URL | Amazon S3 presigned URL | shared access signature | Cloud Storage signed URL | Ceph RADOS Gateway presigned URLs |

## Choosing between them
<!--meta block=choosing-->

Start by naming which of the three identity problems you have, because the wrong product is expensive to leave. Staff belong in the workforce directory, and everything they touch should reach them through it. Workloads should take the identity the platform attaches to the compute, never a credential a person typed.

| If you need… | Choose | Because |
| --- | --- | --- |
| Staff to reach consoles and internal apps | Workforce directory with SSO | One place to stop new sign-ins; end live sessions as well when someone leaves |
| One of your services to call another | Workload identity attached to the compute | The platform issues and renews it, so nothing is written down |
| A CI job outside the cloud to deploy | Workload identity federation from its OpenID Connect (OIDC) token | Trades a permanent access key for a credential that expires, often in about an hour |
| Millions of users who sign themselves up | Consumer identity product | Built and priced for accounts you never administer |
| A browser to read one private object | A signed, expiring URL — a [valet key](../patterns/distributed/routing/valet-key.md) | Keeps the bytes out of your service and your credential out of the browser |
| A contractor to hold admin for two hours | Just-in-time elevation | The need ends after two hours, and the grant ends with it |
| A database password out of the repository | Secrets manager, read by a workload identity | Moves the secret somewhere revocable; AWS logs reads by default, but on Azure and Google Cloud you must turn read logs on |
| To answer "who did this" six months later | Control-plane audit trail, exported to locked storage | By default AWS and the Azure activity log keep 90 days, and Microsoft Entra audit logs 30 at most; Google Cloud keeps admin activity for 400 |

AWS builds identity governance from several services, while Microsoft sells the core of it as one product, Microsoft Entra ID Governance. That product covers account changes when someone joins, changes job or leaves, plus access review and privileged access. On AWS, IAM Identity Center assigns staff to accounts, and IAM (identity and access management) Access Analyzer finds unused access. Just-in-time elevation for account roles comes from a partner tool or from Temporary Elevated Access Management (TEAM), an open-source application that you run yourself. Both clouds keep permissions, guardrails and the audit trail in separate services. If you move from AWS to Azure, permissions go to Azure RBAC, resource guardrails to Azure Policy and the audit trail to two logs. Plan the move as design work, not as a change of names.

Human sessions and workload credentials need different lifetimes, and the same number cannot serve both. A workload renews automatically, so a short lifetime costs little and limits what a leaked credential can do. Check for caching: Azure caches managed identity tokens for about 24 hours, so a change to the identity's groups or app roles can take hours. A person who must sign in again every hour looks for a way to avoid it. Conditional access fixes that: long sessions for routine work, a fresh proof when the request is sensitive.

Consumer identity is the third case and the one that shapes the bill. These products are priced mainly by monthly active user, not by request. Key your user record by your own ID. A later migration still moves accounts and credentials, but in your own data only the mapping rows change. The provider runs the sign-in session for you. Build a [secure session manager](../patterns/security/secure-session-manager.md) only for a session your own application keeps after sign-in.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Give each customer your own ID from the first order.** — Your product has 1 million customers and 30 million orders. A mapping table holds one row per customer, linking your ID to the provider's subject identifier. Moving providers then rewrites 1 million mapping rows and touches no order. You pay for one extra table kept in step with the provider, plus one more lookup at sign-in.
- **Set credential lifetime by how fast you must cut someone off.** — A script assumes an AWS role at 10:00. Its credential leaks at 10:05. With the default lifetime of one hour, the thief can use it until 11:00, unless you revoke the role's sessions. You set 15 minutes, so it stops at 10:15. Clients must then renew more often, so build renewal first. Scope the role by [least privilege](../patterns/security/least-privilege.md) too: a short credential with broad rights still opens everything.
- **Decide before an outage whether live sessions survive one.** — Your identity provider is down for 40 minutes. Each service has cached the public keys that check signed tokens. A customer who signed in ten minutes earlier with a one-hour token keeps working, because the service checks the token itself. New sign-ins and renewals wait for the recovery.
- **Make grants expire by default.** — Hand out elevated access through just-in-time elevation, such as a contractor holding admin for two hours. The grant lapses on its own, and someone must renew it on purpose. Access nobody needs then disappears without a cleanup project.

### Bad
<!--meta polarity=bad-->

- **Putting customers in the staff directory.** — A staff directory assumes an administrator creates every account, but customers sign themselves up. The mismatch hides at a thousand users; at a million, leaving is a migration. Put customers in a consumer identity product from the first user.
- **Storing the provider's subject ID on every order.** — You have 1 million customers and 30 million orders. The new provider issues its own IDs, so you rewrite 31 million rows. Key orders to your own customer ID instead, so only the mapping rows change in your data.
- **Trusting the network a call came through.** — You let every call from the office network in. One infected laptop there can then call each internal service with no sign-in. Check the caller's identity on each call instead.
- **Letting every request check with central identity, with no cached keys.** — Forty services call the identity service on every request. When it is down for ten minutes, all forty refuse everyone, including the customers who are already signed in. Cache token-checking keys wherever sessions must outlive an outage. The price is that a token you revoke still passes the local check until it expires.

## Use cases
<!--meta block=usecases-->

- **Your staff sign in to a console.** — Use the workforce directory with single sign-on. When someone leaves, end the live sessions as well as the account. In AWS IAM Identity Center the order matters: remove the user's assignments and group memberships, end the session, then disable the user. A disabled user with an open session can still assume new roles.
- **Your services call each other's APIs.** — Take the workload identity the platform attaches to the compute, never a credential a person typed. For a CI job outside the cloud, use workload identity federation from its OpenID Connect (OIDC) token. That is [federated identity](../patterns/distributed/coordination/federated-identity.md) as a platform feature.
- **Your customers sign in to the product you sell.** — Use a consumer identity product from the first user: customer accounts are hard to move. Map your own customer ID to the provider's subject identifier, so a move rewrites mapping rows, not orders. Add a [secure session manager](../patterns/security/secure-session-manager.md) only for sessions your application keeps.
- **Ten support engineers must restart servers but never delete them.** — Give their group a role with the restart action and no delete action. The resource authorization engine is the [authorization enforcer](../patterns/security/authorization-enforcer.md): it refuses the delete in the console and in scripts alike. It does not decide what users can do inside your own application, so build that check separately.
- **You need a record of who changed what that insiders cannot edit.** — Start with the built-in control-plane audit trail, which callers cannot edit. It is a [secure logger](../patterns/security/secure-logger.md) you do not build. Export it for longer retention. An administrator can delete an unprotected copy, so keep it in a separate account, under a write-once lock that administrators cannot lift.
- **You must pick an identity product for customers that are companies.** — You sell to 200 companies. Each signs in its staff with company accounts. Choose a consumer identity product with enterprise login for 200 connections. Amazon Cognito allows 300 per user pool by default. WorkOS charges for each connection. The [comparison of identity providers](../comparisons/identity-providers.md) covers protocols and tenancy.

## What does not port
<!--meta block=portability-->

- **The boundary a permission is scoped to differs**: the usual unit is an AWS account, an Azure subscription or a Google Cloud project. An Azure subscription is divided into resource groups, and you can grant on one group. A Google Cloud project works more like one such group than like a subscription. So a grant on a whole subscription can reach far more than a grant on one project. Check again what each policy can reach, instead of translating the document.
- **Identity policies and resource policies compose differently**: inside one AWS account, an allow on the resource is usually enough on its own. Across AWS accounts you need both. On Azure and Google Cloud, one role assignment at a scope is enough, and the scopes below inherit it. Denies differ too: you can write one on AWS and Google Cloud, but you cannot directly create an Azure deny assignment. Port the deny paths first.
- **A role is not the same object everywhere**: on AWS it is an identity a caller assumes under a trust policy. On Azure and Google Cloud it is a named bundle of permissions, granted to a principal at a scope. Copying role names produces grants that read correctly and permit different things, so map on the permissions they carry.
- **Long-lived access keys have a short-lived replacement everywhere**: each of the three clouds can federate an external workload's own token into a temporary credential. If you move the keys as keys, you also move the risk that one leaks. Replacing them takes one trust setup for each external workload, and then there is no stored key to leak.
- **Sharing a resource across accounts works differently**: AWS Resource Access Manager shares a supported resource with another account. On Azure and Google Cloud, you grant the other team's identity a role on the resource. Across Azure tenants, Azure Lighthouse delegates a subscription or resource group. List who uses each shared resource before you migrate, because you must create each grant again.
- **Consumer identity is the least portable thing on this page**: your users, their profile attributes and their password hashes live inside the product. Amazon Cognito does not let you retrieve passwords, while Google's Identity Platform can export its password hashes. Microsoft documents no such export for Entra External ID, so plan without one. Without the hashes, move each user at the next sign-in while the old provider still runs. Users who have not signed in by the cutover must reset their password. Social and enterprise logins have no password to move. Before you commit, price the months in which both providers run.
- **Where multi-factor is required lives in a different layer**: in AWS IAM the requirement can be a condition inside the permission statement. In Microsoft Entra it is a setting of the tenant or a Conditional Access policy, applied at sign-in. For Cloud Identity accounts it is the 2-Step Verification setting in the Google Admin console. Each provider also sets a minimum. AWS requires multi-factor for the root user. Microsoft requires it for the Azure portal, and for changes that a user makes through the command line or the API. Google requires it in its cloud console, but not yet for accounts that use single sign-on, and some organizations can opt out. These minimums do not cover sign-ins to your own applications. Porting the permissions does not port the requirement that you set. Set the requirement again on the new cloud, and read the rule back afterwards, because a missing one shows no error.
- **Audit retention differs, and you must set up the export**: by default the AWS CloudTrail event history and the Azure activity log keep 90 days. Microsoft Entra audit logs keep 7 days on the free tier and 30 on P1 and P2. Google Cloud keeps admin activity for 400 days. Export the events to storage that you protect from the first day, because an expired event cannot be exported.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Least Privilege](../patterns/security/least-privilege.md) — Scoped roles and short-lived credentials are the mechanism; the discipline is still yours.
- [Valet Key](../patterns/distributed/routing/valet-key.md) — A signed, expiring URL hands a browser one private object without your service.
- [Identity Is the Perimeter](../principles/identity-as-perimeter.md) — Clouds enforce this rule: access is decided from the verified caller, not the network.
- [External Configuration Store](../patterns/distributed/coordination/external-configuration-store.md) — The secret manager holds the credentials a configuration store must only point to
- [Auth & Access](../themes/auth-and-access.md) — Theme on where sign-in and permission checks live

**Generalizes**

- [Identity providers](../comparisons/identity-providers.md) — Which identity product to run or rent, compared on protocols, tenancy and the bill.

**Implements**

- [Federated Identity](../patterns/distributed/coordination/federated-identity.md) — Workload identity federation and external IdP trust are this pattern as a platform feature.
- [Authentication Enforcer](../patterns/security/authentication-enforcer.md) — The managed identity provider is the enforcement point.
- [Authorization Enforcer (RBAC)](../patterns/security/authorization-enforcer.md) — The resource authorization engine evaluates every control-plane call.
- [Secure Logger](../patterns/security/secure-logger.md) — Callers cannot edit the built-in control-plane audit trail; a copy you export needs its own write-once lock.
- [Secure Session Manager](../patterns/security/secure-session-manager.md) — Customer identity services issue, expire and revoke sign-in sessions for you.

<!-- relationships:end -->
