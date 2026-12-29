---
title: Quarantine
description: Holds an external artifact in isolation until checks mark it trusted
area: security
owner: Oleksandr Derechei
tags: [security, validation, boundaries]
status: stable
aliases: [artifact quarantine, artifact vetting, quarantine registry, software supply chain gate, trusted artifact store]
solves: [a public container image went straight into our build with nobody checking it, we pull third-party packages and nothing verifies them before they ship, a vendor image turned out to carry a known vulnerability after we deployed it, "every team scans dependencies differently, or not at all"]
asks: [How do I keep outside packages and base images away from our builds until they pass malware and signature scans?, What is the practice of keeping downloaded dependencies in a separate untrusted store until they are inspected and approved?, How can I check code I download from strangers in a safe place before my team can use it?, "How should we promote upstream images from an untrusted registry to an approved one after CVE, SBOM and signature checks?"]
---

# Quarantine

Puts every externally-sourced artifact into an isolated holding store and runs an agreed set of checks there. It publishes to the trusted store only after a pass, so nothing enters the build unchecked.

## What it is
<!--meta block=description-->

Your build pulls images, packages and modules across your trust boundary, and usually nothing inspects them. Quarantine gives an artifact two states. It arrives untrusted in an isolated store that no production system reads, and an agreed set of checks runs on that copy. A pass republishes it to the trusted store with an annotation, and a blocking failure deletes it. You ship the bytes you inspected. The cost is a wait of minutes to hours before first use.

## Explained
<!--meta block=explain-->

Quarantine is a holding area for outside artifacts, such as base images, packages and infrastructure modules. Each one lands first in an isolated store that nothing in production can read. It gets the checks agreed for its type. Examples are a vulnerability scan, a malware scan, a signature check and a review of the list of parts inside it. A malware hit, a failed signature or a finding at or above an agreed severity rejects it. Anything else is copied to the trusted store, with lesser failures listed in its report. The quarantine copy is destroyed either way. What you ship is exactly the bytes you inspected. Choose it over scanning in each team's pipeline when many teams pull from public sources. A single gate makes the rules the same for everyone and leaves one audit trail.

- **Perishable verdict.** A pass is true only for the day given; stamp the report with an expiry and keep scanning the trusted store.
- **Store separation.** Two stores that share access are one store; separate them by identity and network.
- **Latency.** Checks take minutes to hours; request ahead and notify on finish, or people switch the gate off.

**Example.** On Monday a team requests python:3.12 as a base image. It lands in the untrusted store, and a scan (say, 20 minutes) finds one critical vulnerability. The image is rejected and destroyed, and no pipeline can pull it. A later request for a patched build passes and is published to the trusted store with a 30-day report (the expiry is a setting). On day 30 the report expires and forces a rescan. On day 40 a new vulnerability is published for that image. No pass knew about it, so only the continuous scanner on the trusted store flags it. The cost is the 20 minutes of waiting, which is why teams request images the day before.

## How it works
<!--meta block=structure-->

```mermaid caption="How does an artifact cross from untrusted to trusted? The boundary is the subgraph: nothing in production can read the quarantine store, so the only route out of it is step 5, and a blocking failure deletes the copy instead."
flowchart LR
    REQ["Consumer request — use blocked"]
    EXT[("Public source")]:::ext
    ORCH["Validation orchestrator"]
    subgraph UZ["Untrusted zone"]
        QS[("Quarantine store")]
        CHK["Scanners"]
    end
    TS[("Trusted store")]
    AUD[("Audit trail")]
    REQ -->|"1 signal intent, name the source"| ORCH
    EXT -->|"2 import a local copy"| QS
    ORCH -->|"3 run the agreed checks"| CHK
    CHK -->|"read the copy"| QS
    ORCH -->|"4 record the verdict"| AUD
    QS -->|"5 pass: orchestrator publishes the copy, then deletes it"| TS
    ORCH -.->|"fail: delete the copy"| QS
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Why is this an asynchronous process and not a pipeline stage? The checks are independent and slow. The gate is the publish decision at the end, so a pipeline pulls only from the trusted store and never waits inline for a scan."
sequenceDiagram
    autonumber
    participant T as Workload team
    participant O as Orchestrator
    participant Q as Quarantine store
    participant S as Scanners
    participant P as Trusted store
    T->>O: request image X from public registry
    O->>O: verify requester identity and destination
    O->>Q: import X
    par independent checks
        O->>S: vulnerability scan
    and
        O->>S: malware scan
    and
        O->>S: bill-of-materials and signature
    end
    S-->>O: results, minutes to hours later
    alt no blocking failure
        O->>P: publish with an annotated, expiring report
        O->>Q: delete the local copy
    else a blocking failure
        O->>Q: delete — never published
    end
```

## Variations
<!--meta block=variations-->

- **Push model — the process decides** — The orchestrator evaluates the results itself, promotes on a pass and deletes on a failure. One policy applies to everyone, which suits teams that share a risk tolerance.
- **Pull model — the consumer decides** — The orchestrator publishes the findings through an API and holds the artifact in quarantine for a window. Each team that accepts the report triggers its own promotion into its trusted store, so no workload ever reads quarantine. Use it when one quarantine serves several teams with different risk appetites. The cost is that the trusted store no longer means one thing.
- **Central versus per-team** — A workload team can run its own quarantine, or a central function can standardise it across the organisation. Once several copies exist, centralising is cheaper and the checks stop drifting apart.
- **Outsourced validation** — Vendors sell public-artifact validation as a service, which trades a build-and-maintain cost for a subscription. Weigh both against the risk; keep it in-house where your security requirements need control over which checks run and what a failure means.
- **Per-artifact-type check sets** — Evaluating an operating-system image is not the same work as evaluating a language package or an infrastructure module. Each type therefore gets its own agreed set of checks. The set is fixed per type, because a different set each time makes the verdict meaningless.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Supply-chain risk gets a single choke point**. One place decides what may enter, instead of every pipeline deciding by accident.
- **The trusted label has a clear meaning**. Anything in the trusted store has been through a known set of checks, and the annotation says which.
- **The audit trail is a by-product**. Requester, source, checks run and verdict are recorded per artifact, which covers most of what an audit asks for.
- **Pulls from the trusted store stay as fast as before**. The gate is a store the pipeline already reads, so the wait falls on a new artifact's first request, not on the build.

### Cons
<!--meta polarity=con-->

- **It is a point-in-time verdict**, not a standing guarantee. A vulnerability published tomorrow is in an artifact that passed today, so expire the report and keep scanning continuously.
- **Segmentation is the part people skip**, and skipping it voids the pattern. Trusted and untrusted stores must be separate resources with identity and network controls, or the quarantine store is just another registry someone can pull from.
- **A bypassable gate is not a gate**. Invocation and signalling have to be automated, because any manual step is a step that gets skipped under deadline.
- **Validation takes real time**, minutes to hours. When a synchronous pipeline waits for it, teams tend to turn the gate off.
- **It needs an owner** and an agreed rule set. Without consensus on what "checked" means for each artifact type, the verdicts are inconsistent and nobody trusts them.
- **Vendor trust sits upstream** of all of it. A quarantine cannot fix a supplier with no responsible-disclosure process; it only tells you what today's scanners already know.
- **It is not free to build or run**, and where the risk of skipping verification is genuinely small, the process costs more than it saves.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The workload consumes artifacts** built outside it — public container images, public packages, third-party infrastructure modules, vendor images or installers.
- **Team knows the cost of compromise** — the team understands what a compromised artifact would cost and has decided that risk is worth mitigating.
- **Agreed meaning of validation** — there is agreement on what validation means for each artifact type, so the same checks run every time.
- **Several teams pull from the same public sources**, and one standard gate is cheaper than each of them improvising.

### Avoid when
<!--meta polarity=avoid-->

- **The artifact is produced** by your own team or a trusted partner whose pipeline you already govern.
- **The cost of building** and maintaining the process exceeds the risk it removes.
- **Nobody will own the check set**. Without an owner, the check set goes stale and the quarantine store is just another registry.
- **You need it to catch novel attacks**. It applies known checks, so treat it as a floor and not as a substitute for continuous scanning.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A base image rejected before any pipeline sees it** — A team requests python:3.12, and it lands in the untrusted store. The scan finds one critical vulnerability, so the image is rejected and destroyed. No pipeline can pull it, because no production system reads the untrusted store. A later patched build passes and is republished to the trusted store with its report.
- **A report that expires and a scanner that keeps looking** — The passed image carries a report that expires after 30 days. That period is a setting, and the expiry forces a rescan on schedule. On day 40 a new vulnerability is published, and the continuous scanner on the trusted store flags it. The day-0 pass is never a guarantee.
- **Two stores split by identity and network** — The untrusted and trusted copies live in two separate registry instances. No production identity can read the untrusted one, and the cluster's network and pull policy reach only the trusted one. A pipeline pointed at the wrong store fails to pull.
- **Requests made a day ahead, with a notice on finish** — The scan takes about 20 minutes. Teams request a new image the day before they need it. The orchestrator notifies them when the checks finish. The wait falls on the first request, not on the build, so there is less pressure to switch the gate off.

### Bad
<!--meta polarity=bad-->

- **Two stores that share the same access** — The untrusted and trusted stores are separate names, but one identity can read and write both. Whatever uses that identity can pull from the quarantine store before the checks finish. Two stores that share access are one store, so the gate guards nothing.
- **A manual approval step in the hand-off** — A person must click to promote each artifact after the scan. Under a deadline, someone skips the click or promotes without reading the report. A bypassable gate is not a gate, so automate every hand-off from request to promotion.
- **A build pipeline that blocks on the checks** — Each build waits inline while a new artifact is scanned, which takes minutes to hours. Builds stall, and the team turns the gate off to ship. Request artifacts ahead and notify on finish, so the wait never sits inside a build.
- **A different check set on each run** — One run scans for malware, the next only checks the signature, depending on who triggers it. The verdicts disagree, and nobody trusts what the trusted store holds. Fix one agreed check set per artifact type and give it an owner.

## Use cases
<!--meta block=usecases-->

- **Several teams pull the same public images** — Many teams build on public container images and packages. One gate is cheaper than each team improvising its own scan, and it applies the same rules to everyone with one audit trail.
- **Vendor images and installers cross your boundary** — Your workload runs vendor images or installers whose pipeline you do not govern. Hold each one apart until the agreed checks pass. The checks know only what today's scanners know, so the vendor's disclosure process still matters.
- **You pull outside modules and packages of several kinds** — Your workloads take third-party infrastructure modules and language packages, and each kind needs different checks. Give each kind its own fixed check set, so every module and every package is judged the same way.
- **An audit asks what entered and why it passed** — An auditor wants the requester, source, checks run and verdict for every outside artifact. Quarantine records these per artifact as a by-product, which covers most of what the audit asks.
- **Teams with different risk appetites share one gate** — Publish the findings through an API and hold the artifact for a window. Each team that accepts the report promotes it into its own trusted store, so no workload reads quarantine. The cost is that trusted no longer means one thing.
- **Builds must not wait on a scan** — New base images take minutes to hours to check. Teams request them a day ahead and are notified on finish, so the wait falls on the first request and not on any build.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — import to the untrusted store, run the checks, publish or destroy"
type ArtifactRef = { source: string; digest: string; type: 'oci' | 'package' | 'iac' | 'osimage' }
// A malware hit or a failed signature always sets critical. Only a graded finding may leave it false.
type CheckResult = { name: string; passed: boolean; critical: boolean; detail: string }
const REPORT_TTL_DAYS = 30
// import returns a ref to the copy inside the store, not to the public source.
interface Store { import(ref: ArtifactRef): Promise<ArtifactRef>; publish(ref: ArtifactRef, report: unknown): Promise<void>; destroy(ref: ArtifactRef): Promise<void> }
interface Audit { record(ref: ArtifactRef, results: CheckResult[], verdict: string): Promise<void> }
// The check set is fixed per artifact type. Varying it per request is what
// makes a quarantine verdict meaningless.
const CHECKS: Record<ArtifactRef['type'], ((r: ArtifactRef) => Promise<CheckResult>)[]> = {
  oci: [scanVulnerabilities, scanMalware, verifySignature, evaluateBillOfMaterials],
  package: [scanVulnerabilities, scanMalware, evaluateBillOfMaterials, checkLicence],
  iac: [scanPolicy, verifySignature],
  osimage: [scanVulnerabilities, scanMalware, verifySignature],
}

async function quarantine(ref: ArtifactRef, untrusted: Store, trusted: Store, audit: Audit) {
  // Copy first: the checks and publish both read this copy, so you ship the bytes you inspected.
  const copy = await untrusted.import(ref)
  try {
    // A check that throws counts as a critical failure.
    const results = await Promise.all(
      CHECKS[ref.type].map((check) =>
        check(copy).catch((e): CheckResult => ({ name: 'check-error', passed: false, critical: true, detail: String(e) })),
      ),
    )
    // A lesser finding, such as a minor vulnerability, stays in the report and does not block.
    const blocking = results.filter((r) => !r.passed && r.critical)
    if (blocking.length > 0) {
      await audit.record(ref, results, 'rejected')
    } else {
      // Record first, so nothing is trusted without an audit entry.
      await audit.record(ref, results, 'passed')
      await trusted.publish(copy, { results, expiresInDays: REPORT_TTL_DAYS })
      // 'passed' with no 'published' after it: look in the trusted store, the publish may have failed.
      await audit.record(ref, results, 'published')
    }
  } finally {
    // Destroy either way: an artifact reachable by accident is used by accident.
    await untrusted.destroy(copy)
  }
}
```

## In the wild
<!--meta block=wild-->

- **Azure Container Registry** — Image quarantine, a preview feature, hides an image from normal users until it passes a security scan. {#wild-acr-quarantine}
- **Sonatype Repository Firewall** — Quarantine mode blocks download of a proxied public component that fails policy until it is released. {#wild-nexus-firewall}
- **Harbor** — Cloud Native Computing Foundation project; a project setting blocks pulls of images with a vulnerability at or above a chosen severity. {#wild-harbor}
- **JFrog Artifactory** — Curation, since 2023, blocks risky public packages at the remote repository before they are downloaded. {#wild-artifactory}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Check set per artifact type** — Fixed per type and agreed in advance. For an image, use `trivy image` for vulnerabilities, `clamscan --recursive` on the unpacked layers for malware, `syft` for the bill of materials, and `cosign verify` for the signature. A set that varies per request makes the trusted label meaningless.
- **Report expiry** — How long a pass remains valid before the artifact must be revalidated. The sketch and example use 30 days; shorten it for artifacts that are more exposed.
- **Failure severity threshold** — Which findings block promotion and which are recorded and allowed through. The threshold applies to graded findings, such as vulnerabilities; a malware hit or a failed signature always blocks. The sketch blocks on critical failures only.
- **Quarantine retention window** — In the pull model, how long an artifact waits in quarantine before it is deleted. Teams promote it into their trusted stores within that window.

### Signals to watch
<!--meta polarity=signal-->

- **Time from request to trusted** — The number that decides whether teams use the process or route around it.
- **Rejection rate by source and artifact type** — Shows which upstream sources are actually costing you, and where an approved-vendor conversation is overdue.
- **Pulls from outside the trusted store** — Any non-zero value is a bypass, and a bypassable gate is not a gate.
- **Age of the oldest passing report** — Rising age means artifacts in production are trusted on evidence nobody has refreshed.

### Failure modes under load
<!--meta polarity=failure-->

- **The gate gets bypassed under deadline** — Nothing in the build says an artifact was never checked, so watch pulls from outside the trusted store.
- **Segmentation is nominal** — When one identity can read both stores, whatever uses it can pull an artifact that nobody has checked.
- **Slow checks block a synchronous pipeline** — Validation takes minutes to hours, and teams turn off a gate that holds up their builds. Let the pipeline pull from the trusted store and never wait for the scan.
- **Stale trust** — An artifact that passed months ago carries a vulnerability published since, and nothing rechecks it. Rescan it when its report expires, and keep the continuous scanner on. On a new blocking finding, block pulls of that digest and tell the teams that run it. Then request a patched build through quarantine.

### Readiness checklist
<!--meta polarity=check-->

- Trusted and untrusted stores are separate resources with separate access control.
- Consumption from anywhere but the trusted store is blocked by an admission policy (Kyverno, Azure Policy), not by convention.
- Invocation and signalling are automated end to end, with no manual step to skip.
- The check set per artifact type is written down and has an owner.
- Reports carry an expiry, and continuous scanning runs after promotion.
- A new blocking finding on a trusted artifact blocks further pulls of it and notifies the teams that run it.
- Failed artifacts are deleted rather than left where someone can reach them.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Securing Availability](../../themes/securing-availability.md) — Keep an external artifact isolated until checks mark it trusted. {#fluency-securing-availability}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Intercepting Validator](./intercepting-validator.md) — Same instinct at a different boundary: check untrusted input before anything acts on it
- [Least Privilege](./least-privilege.md) — The trusted and untrusted stores are only separate if access to each is scoped
- [Canary Release](../distributed/routing/canary-release.md) — Verify the artifact before release, then expose it progressively once it ships
- [Containerization](../distributed/coordination/containerization.md) — Images are the commonest artifact quarantine holds; the immutable image is the unit it scans and republishes.

**Often confused with**

- [Gatekeeper](../distributed/routing/gatekeeper.md) — Gatekeeper validates a request at runtime; quarantine validates an artifact before you ever ship it

**Implemented by**

- [Storage](../../capabilities/storage.md) — Object malware scanning reports a result for an upload and can tag it. You build the rest: keep the upload apart until it is clean, then promote or delete it.
- [Compute](../../capabilities/compute.md) — A container image registry holds the trusted and untrusted stores. Harbor ships the scan and the pull block. With Azure Container Registry, add Defender for Containers and a cluster admission policy.

<!-- relationships:end -->
