---
title: Identity providers
description: "Self-hosted Keycloak, Authentik, Ory and ZITADEL against the managed answers from your cloud, Auth0 and Okta"
area: comparisons
owner: Oleksandr Derechei
tags: [security, authentication, access-control, cloud]
status: stable
aliases: [keycloak, ory, authentik, zitadel, cognito, auth0, okta, idp, identity provider, sso, single sign-on, entra id, firebase auth, saml, oidc]
solves: [I cannot tell whether to run our own login server or pay a vendor per user, every service we write ends up with its own login page and its own users table, an enterprise customer is asking for SAML single sign-on and we have no way to give it to them, our per-user login bill grows faster than the revenue those users bring, we want to move off our login vendor and cannot get the password hashes out]
asks: [How do I choose between Keycloak and Auth0 for signing people in across all our applications?, "Which ready-made products handle accounts and sign-in for many apps, and how do their licenses and prices compare?", Should we set up the sign-in system ourselves for free or rent one from a company?, At how many monthly active users does operating ZITADEL or Ory beat Okta pricing if we need SCIM and LDAP?]
---

# Identity providers

Six ways to stop every service writing its own login, four self-hosted and two managed, compared on license, operating work and how the bill grows.

## What this compares
<!--meta block=description-->

Pick an identity provider once, and every service you write delegates login to it. Pick badly and leaving is expensive for two reasons. You move users whose password hashes may never export, and you re-point every application that trusted the old issuer. This page compares four servers you run, the [managed identity](../capabilities/identity.md) your cloud sells, and Auth0 and Okta, two products of one vendor. Nearly all speak OpenID Connect (OIDC), so license, enterprise features and cost curve decide.
## Explained
<!--meta block=explain-->

An identity provider is the server your services send people to for login. It returns a signed token, which each service checks against its issuer, the address that names the signer. Every product except Google's Identity Platform offers applications OIDC, the login layer on OAuth2. Enterprise buyers also want Security Assertion Markup Language (SAML), a sign-in format, and login against their staff directory (directory federation). Many ask for System for Cross-domain Identity Management (SCIM), which copies user accounts between systems. Products differ on all three, so filter on those rows. Managed products charge per user, active or licensed, so growth raises the bill. Self-hosting makes you own a service every login depends on. Publish its issuer on a hostname you control, and token checks can outlive the product if the next keeps that address. The Affero General Public License (AGPL) makes you publish source to users of a modified copy, and to anyone who receives it inside your product. Choose how you split customers (the tenancy model) before you have tenants, because a later change moves users tenant by tenant.

**Example.** Illustrative numbers. A managed provider charges 0.02 dollars per monthly active user. Self-hosting costs 1,000 dollars a month in servers and engineer time, nearly flat as users arrive. The lines cross at 1,000 divided by 0.02, or 50,000 users. At 10,000 users managed costs 200 dollars and wins. At 200,000 it costs 4,000, four times the self-hosted figure. If password hashes cannot be exported, each password moves at its owner's first login on the new provider. Both providers then run for months, and users who stay away must reset.

## The contenders
<!--meta block=contenders-->

- **Keycloak** — An Apache-2.0 project of the Cloud Native Computing Foundation (CNCF), started at Red Hat. SAML, OIDC, Active Directory and Lightweight Directory Access Protocol (LDAP) support are built in, with no paid tier. The price is operating weight: you cluster and upgrade a Java service and its database. Red Hat sells a supported build, and third parties such as Cloud-IAM and Phase Two sell it hosted.
- **Authentik** — An open-source core from Authentik Security that includes SAML, LDAP and SCIM. Password lockout and user sync to Google Workspace or Entra ID are paid enterprise features. You assemble login sequences from stages in the admin interface, with no compiled plugin. The vendor sells no hosted version. Release 2026.11 removed its multi-tenancy preview, so isolated tenants need separate deployments.
- **Ory** — Apache-2.0, and identity as separate services, not one server. Kratos holds users, Hydra issues OAuth2 and OIDC tokens, Keto checks permissions, and Polis accepts enterprise SAML sign-in. You assemble the parts yourself, including the login interface. Security fixes reach the free edition only with its next release. Ory aimed for one release a year, plans two from 2027, and promises no patch in between. Faster patches need a paid license or Ory Network, the vendor's hosted version. Organizations for business customers need the Enterprise License, or Ory Network's Growth plan. SAML and SCIM on Ory Network need its Enterprise plan.
- **ZITADEL** — Written in Go, API-first and multi-tenant by design. Its core is event-sourced: every change to a user or a grant is stored as an event. The server moved from Apache-2.0 to AGPL-3.0 in 2025; its login app is under a permissive license. The vendor sells a commercial license that replaces the AGPL, and a hosted version, ZITADEL Cloud.
- **Your cloud's own** — Amazon Cognito user pools, Microsoft Entra ID for workforce, Entra External ID for customers, or Google's Identity Platform with Firebase Auth. Each is proprietary, operated for you, and wired into its own platform's authorization. For staff logins, AWS has IAM Identity Center and Google has Cloud Identity; this page compares neither.
- **Auth0 and Okta** — One identity vendor since Okta bought Auth0. Auth0 serves customer logins, and Okta mainly staff logins. Every protocol works from the start. On Auth0, your plan decides the support level and the enterprise connections. Ping Identity, FusionAuth and newer vendors such as WorkOS and Clerk get no column here; WorkOS bills enterprise single sign-on per customer connection.

## How they compare
<!--meta block=matrix-->

| Criterion | Keycloak | Authentik | Ory | ZITADEL | Your cloud's own | Auth0 / Okta |
| --- | --- | --- | --- | --- | --- | --- |
| License | Apache-2.0 | MIT core, paid enterprise tier | Apache-2.0, except Polis's paid enterprise folder | AGPL-3.0 since 2025, or a paid commercial license | Proprietary | Proprietary |
| Who operates it | You, or a third-party host | You | You, or Ory Network | You, or ZITADEL Cloud | Your cloud provider | The vendor |
| How the bill grows | With infrastructure | Infrastructure; enterprise tier per registered user, active or not | Infrastructure; Ory Network per daily active user | Infrastructure; Cloud per daily active user | Per monthly active user; Entra ID per licensed user | Auth0 per monthly active user; Okta workforce per licensed user |
| Protocol surface | OIDC and OAuth2; issues and accepts SAML | OIDC and OAuth2; issues and accepts SAML | OIDC and OAuth2 from Hydra; accepts SAML through Polis, and issues it only with a paid license | OIDC and OAuth2; issues and accepts SAML | Entra ID and External ID issue OIDC and SAML; Cognito issues OIDC and accepts SAML; Identity Platform accepts both and issues neither | OIDC and OAuth2; issues and accepts SAML |
| What you run | A Java service and a database, clustered | Server, worker and PostgreSQL | Several services, each with a store | A Go API service, a login service and PostgreSQL | Nothing | Nothing |
| Directory federation | LDAP and Active Directory built in | LDAP source, plus an LDAP provider for legacy apps | No built-in LDAP login; Polis takes staff users in over SCIM, and your webhook code creates the accounts | LDAP, Active Directory and other external providers, per organization | Cognito, Identity Platform and External ID only through a SAML or OIDC provider; Entra ID is the directory | Active Directory and LDAP through an agent |
| Multi-tenancy model | Organizations inside one realm; a realm per tenant for a few strongly isolated ones | One deployment per tenant; brands change only the look and default flows | Organizations if you pay; otherwise one deployment per tenant | Organizations, by design | Cognito pool or app client per tenant; Identity Platform tenants inside one project; Entra ID apps can admit other Entra directories; an External ID app serves one | Auth0 Organizations; on Okta, one shared org or one org per tenant |
| Audit trail | Event log in the database, off by default, retention you set | Events stored, retention configurable | Logs to standard output; you collect them | Every change stored as an event; Cloud shows 1 day on Free, 2 weeks on Pro | CloudTrail for Cognito; sign-in logs for Entra, kept 30 days on Entra ID P1 or P2, and seven on its free tier and External ID; Identity Platform activity logs, off by default | Auth0 keeps logs 1 to 30 days by plan; Okta keeps 90 days |
| Cost of leaving | Your database, password hashes included; only the command-line realm export carries users. With a third-party host, put the export in the contract | Config and database on your disk, password hashes included | Each service's store is yours; Ory Network's API returns users, with password hashes if you ask | Your database; Cloud's export call can include password hashes | Cognito exports users, not password hashes; Identity Platform exports both; both Entra products export user profiles, but their API returns the password as null | Password hashes only by support case, and not every request qualifies: Auth0's on a paid plan, Okta's only toward Auth0; re-point every integration |
| Passkeys, multi-factor login and SCIM | All three; SCIM in, supported since 26.8 and enabled per realm | All three; SCIM in and out | Passkeys and multi-factor in Kratos; SCIM in through Polis and your webhook code | All three; SCIM in, for users but not groups | Multi-factor on all; passkeys on both Entra products and on Cognito above its Lite plan, but not yet on Identity Platform. Entra ID sends SCIM to apps and takes it in as a paid add-on; External ID only sends it; Cognito and Identity Platform need your own sync code | Auth0: passkeys on every plan, multi-factor on paid plans, SCIM in through enterprise connections. Okta: passkeys, multi-factor, SCIM out to apps |

## Choosing between them
<!--meta block=choosing-->

Start without a separate login server. Your framework's own session authentication is the right answer until a second application needs the same users, or an enterprise buyer asks for single sign-on. Wait for one of those events.

Choose Keycloak when you want every feature free under a permissive license, and someone will operate a clustered stateful service. The European physics laboratory (CERN) had about 13,000 applications behind it in January 2025, and says that takes permanent effort. Choose Authentik when a smaller team wants self-hosted single sign-on with login flows it configures without code. It suits one user base, not isolated tenants. Choose your cloud's own when you are committed to one platform, because login then plugs into that platform's authorization, and the provider keeps it available. Google documents Identity Platform for inbound OIDC and SAML only, so do not plan on it as the login server for third-party applications.

Choose Auth0 for customers, or Okta for staff, when you want no login server to run and no tie to one cloud. Both also serve the issuer from your own hostname, which your cloud's own service does not. The bill grows with your users, so price your expected user count before you sign.

Choose ZITADEL for multi-tenant SaaS where the API, not an admin console, is the primary interface. Check that the AGPL suits how you ship, or buy the commercial license. Choose Ory when you want components, not one server: a custom login experience and your own permission model. If your business depends on that login, budget for the paid patches.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Publish the issuer on a hostname you own** — Every service's [token check](../patterns/security/authentication-enforcer.md) trusts one address, the issuer. On a self-hosted server, Auth0 or Okta, serve that whole address from your own hostname, at the cost of running it. A later product can keep that issuer only if it serves the same path. Keycloak always puts its realm name in it. Clients and user ids still move. Cognito, Entra and Identity Platform keep the vendor's issuer, so leaving changes every service.
- **Price the crossover before you sign** — Illustrative: managed costs 0.02 dollars a user, and self-hosting 1,000 dollars a month. The lines cross at 50,000 users. Rerun the sum before renewal.
- **Register services as machine clients** — Give each service its own client, not a user account, so the audit log separates services from people. Check the price: Cognito charges for each machine token request, so cache each token until it expires. You pay with a second kind of client to configure and audit.
- **Pick the tenancy model before the first tenant** — Decide how you split customers, whether realms, organizations or per-tenant pools, before any customer signs up. Changing the [tenancy model](../patterns/distributed/routing/multi-tenancy.md) later means moving users and re-issuing tokens, tenant by tenant. The cost is that you decide before you know what your customers need.

### Bad
<!--meta polarity=bad-->

- **Hardcode the vendor issuer in every service** — Each service carries the vendor's issuer address in its own code. Leaving the vendor then means a code change and a deploy for each one. Until the last one moves, you pay the managed bill.
- **Never ask whether password hashes export** — You pick Cognito for a ticketing app and never test the export. At 80,000 users you plan the move, and Cognito exports no password hashes. You run both providers for months, and users who stay away must reset.
- **Patch an AGPL login server your customers reach** — You read that AGPL binds nothing when you run the server unmodified and internally. Then you patch it, and your customers log in through it, or you ship it inside your product. You must offer that copy's source to the people who use or receive it, a cost you never priced.
- **Choose on OIDC alone** — Nearly every product here speaks OIDC, so it tells you little. Your first enterprise buyer asks for SAML and directory federation, and the product you picked lacks one. You lose the deal or start a migration, so check those two rows first.

## Use cases
<!--meta block=usecases-->

- **A new product needs its first login** — Start with your framework's own session login. Pick a provider, with its exit cost in view, when a second application needs the same users or an enterprise buyer asks for single sign-on.
- **You sell to enterprise buyers** — They expect your login to accept their SAML sign-in and their directory, as well as OIDC. Filter on the protocol, directory and SCIM rows first.
- **Your managed identity bill grows with your users** — Recompute the crossover against self-hosting before each renewal.
- **You already run on one cloud** — Your cloud's own [identity](../capabilities/identity.md) service keeps login available for you. Check its limits in the protocol and exit rows.
- **You split customers into tenants** — Organizations in Keycloak or ZITADEL separate [tenants](../patterns/distributed/routing/multi-tenancy.md) inside one realm or instance. A Keycloak realm or a Cognito user pool per tenant isolates them more, but you configure each one. Match the product to the isolation you need before the first tenant arrives.
- **A second application needs the same users** — With one issuer, every application trusts tokens from the same place. This is the [federated identity](../patterns/distributed/coordination/federated-identity.md) pattern.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Prefer Managed Services](../principles/managed-services.md) — The rent-by-default rule this choice starts from
- [Multi-Tenancy](../patterns/distributed/routing/multi-tenancy.md) — Realms, organizations and per-tenant pools are this pattern's isolation choices, picked per product.

**Alternative to**

- [Secure Session Manager](../patterns/security/secure-session-manager.md) — Framework session login is enough until a second app or an enterprise buyer needs shared login

**Specializes**

- [Identity & Access](../capabilities/identity.md) — The identity-provider slice of the identity capability, argued product by product, for workforce and customer logins.

**Implements**

- [Federated Identity](../patterns/distributed/coordination/federated-identity.md) — You run this pattern yourself with Keycloak, Authentik, Ory or ZITADEL, or rent it from Cognito, Entra or Auth0.
- [Authentication Enforcer](../patterns/security/authentication-enforcer.md) — The issuer these products give you is what every service's token check points at.

<!-- relationships:end -->
