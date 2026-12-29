---
title: Object stores
description: "Object stores compared: rent S3, Azure Blob or Google Cloud Storage, or run MinIO, Ceph or SeaweedFS, compared on S3 compatibility and exit cost"
area: comparisons
owner: Oleksandr Derechei
tags: [persistence, durability, cloud]
status: stable
aliases: [s3, minio, ceph, seaweedfs, blob storage, gcs, object storage, amazon s3, azure blob storage, google cloud storage, s3 alternative, minio alternative]
solves: [we need cloud-style file storage but it has to run on our own hardware, I cannot tell whether running our own object storage is cheaper than paying a cloud for it, file uploads are outgrowing the app server disk, a second app server cannot see the files the first one saved, egress fees make it expensive to read our own data back]
asks: ["How do I choose between S3, Azure Blob and Google Cloud Storage for storing user uploads?", "Which self-hosted servers speak the S3 API, and how do MinIO, Ceph and SeaweedFS differ?", "Where should I keep lots of photos and videos, with a big cloud company or on my own machines?", "How do AGPL licensing, S3 API coverage and egress charges compare across hosted and self-run blob servers?"]
---

# Object stores

Amazon Simple Storage Service (S3), Azure Blob Storage and Google Cloud Storage against MinIO, Ceph and SeaweedFS. The page compares who operates the disks, which license you inherit, and what it costs to read your data back out.

## What this compares
<!--meta block=description-->

An object store keeps blobs, written and replaced whole, in one flat namespace addressed by key over HTTP. The deciding split is rent versus run: three rented cloud stores against three open-source servers you run. They differ on S3 compatibility, operational load, license terms and exit cost.
## Explained
<!--meta block=explain-->

An object store keeps whole files, called objects, addressed by key over HTTP. Your service hands the client a time-limited signed link and the bytes flow straight to the store, never through your servers. Rent your cloud's own store by default. Run an S3-compatible server only on your own hardware or at the edge, and only if one team can own it. A rented store costs you lock-in. A self-run AGPL (Affero General Public License) server carries license duties once you modify it and serve users with it.

- **The S3 interface is the one most others copy.** Azure has its own.
- **Cloud egress is metered per gigabyte.** AWS, Azure and Google waive it for a full exit on request, and cut it for European multicloud use.
- **The AGPL covers network use.** Serve users with a modified server, and you owe them its source. Running it unmodified brings no such duty.

**Example.** You hold 50 terabytes (TB), which is 50,000 GB (gigabytes), in a cloud store. You copy it to another provider and keep using the store. Illustratively, reading data out costs 0.09 dollars per GB, so the copy costs 50,000 times 0.09, or 4,500 dollars. In Europe, ask for the lower multicloud rate first. Move all your data off the store for good, and the fee is waived on request. AWS and Google allow this for one service, while you keep the others. Azure usually wants every subscription cancelled. Ask first and read the terms: AWS wants two months' notice.

## The contenders
<!--meta block=contenders-->

- **Amazon S3** — The store whose API most of the others implement. AWS operates it and bills per gigabyte stored, per request and per gigabyte of egress. Storage classes run from S3 Standard, for hot data, down to S3 Glacier Deep Archive. A read after a write returns the new object, not the old one.
- **MinIO** — A single S3-compatible binary you run yourself, erasure-coding across the drives you hand it. The AGPLv3 community repository was archived in 2026 and gets no more fixes. MinIO, Inc. now sells AIStor under a commercial license. Its free edition is for development and test only, on one node, so production needs a paid plan. Silo (`pgsty/silo`), a community fork, still ships AGPLv3 builds with fixes and the full web console.
- **Azure Blob Storage** — Microsoft's object store, operated by Azure, speaking its own API rather than an S3-compatible one. That costs portability: code that must run on both clouds needs an abstraction layer. Access tiers cover hot through archive.
- **Google Cloud Storage** — Google's object store, operated by Google, with an S3-interoperable XML API beside its native one. Many existing S3 clients work against it with a new endpoint and new keys. Multi-region buckets serve one bucket from several regions without you building the replication.
- **Ceph with the RADOS (Reliable Autonomic Distributed Object Store) Gateway** — A distributed storage platform under LGPL (Lesser General Public License). It serves block volumes, a POSIX (Portable Operating System Interface) filesystem and S3-compatible objects from one cluster. It is heavy to operate: the cost is people, not disks. The Ceph Foundation, part of the Linux Foundation, funds it, and International Business Machines (IBM) sells a supported build, IBM Storage Ceph. In December 2026, install Tentacle (20.2) or Umbrella (21.2); older releases are past their planned end of life.
- **SeaweedFS** — An Apache-2.0 store built for very large numbers of small files, with an S3-compatible gateway in front of it. The community project releases often; 4.59 is the version of December 2026. Seaweed Data sells an Enterprise Edition, priced by stored terabyte, that adds self-healing and file recovery.

## How they compare
<!--meta block=matrix-->

| Criterion | Amazon S3 | Azure Blob | Google Cloud Storage | MinIO | Ceph RGW | SeaweedFS |
| --- | --- | --- | --- | --- | --- | --- |
| Speaks the S3 API | Native | No — its own API | S3-interoperable XML API | Yes | Yes, via the gateway | Yes, via the gateway |
| Who operates it | AWS | Microsoft | Google | You | You | You |
| License | Proprietary service | Proprietary service | Proprietary service | Community code AGPLv3, archived; AIStor is commercial | LGPL | Apache-2.0; a paid Enterprise Edition exists |
| Ops burden | Policy and lifecycle only | Policy and lifecycle only | Policy and lifecycle only | One binary to run and patch | High; needs a dedicated operations team | Moderate; more components than MinIO |
| Typical deployment | AWS regions | Azure regions | Google Cloud regions | On-premises, edge, continuous integration (CI) | Private cloud, research computing | On-premises, small-file archives |
| Durability design | Stored redundantly across three or more zones, except One Zone classes; designed for 11 nines a year | Copies: local, zone or geo-redundant; at least 11 nines a year | Erasure coding in one region or several; designed for at least 11 nines a year. A zonal bucket can be lost with its zone | Erasure coding across your drives | Replicated or erasure-coded pools | One copy by default; set replication per volume. Full volumes can move to erasure coding: 10 data parts plus 4 parity parts, so any 4 can be lost |
| Read after write, inside one region or cluster | Strong | Strong | Strong | Strong | Strong | Strong with one metadata server or a shared metadata database; eventual when several servers each keep their own |
| Cold tiering | Storage classes down to deep archive | Access tiers down to archive | Storage classes down to archive | Lifecycle transition to a remote tier; not in the free AIStor edition | Lifecycle rules onto cheaper pools | Scheduled move of full volumes to an S3 cloud; the index stays local |
| Cost of reading it all back out | Metered egress per gigabyte; waived on request if all your data leaves S3; reduced on request for multicloud use in the European Union (EU) and the United Kingdom (UK) | Metered egress per gigabyte; waived on request if you leave Azure entirely; at cost on request for European multicloud use | Metered egress per gigabyte; waived on request if all your data leaves Cloud Storage; free after setup for EU and UK multicloud use, single-region buckets only | Bandwidth you already pay for | Bandwidth you already pay for | Bandwidth you already pay for |
| Also serves file or block (from a server, not a client mount) | File: S3 Files serves a bucket over NFS (2026); AWS Transfer Family, a separate managed service, adds SFTP; block is separate | File: NFS 3.0 and SFTP on accounts with a hierarchical namespace; block is separate | File transfer only: SFTP to a bucket through Cloud FTP, a separate managed service. Cloud Storage FUSE is a client mount; block is a separate service | File transfer only: SFTP and FTP onto buckets; no mount, no block | Yes — block volumes and a POSIX filesystem | File transfer only: SFTP and WebDAV servers; FUSE is a client mount; block is in beta, not for data you cannot lose |
| Governance to weigh | Vendor roadmap; closed source, so no fork possible | Vendor roadmap; closed source, so no fork possible | Vendor roadmap; closed source, so no fork possible | AGPL network clause; repository archived in 2026, so no more fixes from MinIO, Inc. | Foundation-funded, many contributing vendors | Community project; one company sells the Enterprise Edition |

## Choosing between them
<!--meta block=choosing-->

In a public cloud, use the native store, and price the exit before you fill it. AWS, Azure and Google waive egress for a full exit, on request. At AWS and Google, that means all your data leaves the one service. At Azure, it usually means that you cancel every subscription. Reads over the internet and partial moves stay metered; S3 data transfer inside the same region is free, but each request is still billed. European customers who run two clouds in parallel pay less since September 2025. For that traffic Google charges nothing in the European Union (EU) and the United Kingdom (UK). You must set it up first, and it covers single-region buckets only. Azure bills this traffic at cost, and AWS reduces the rate for EU and UK customers; both need a request.

Choose a rented store with no egress fee when egress is the part of your bill that grows. Cloudflare R2 is one: it speaks the S3 API and Cloudflare operates it. It has no column, because the table compares the three large clouds' own stores with servers you run. Unlike Amazon S3, it has no object versioning and no archive class. It also lacks the S3 calls for object tags, access control lists, bucket policies and Object Lock.

Choose a self-run S3 server when you need the S3 API on-premises or at the edge and one team can own the cluster. MinIO was the default, but its community repository was archived in 2026, so pick a maintained build. Run the Silo fork to keep MinIO's data format and license, but one person, at Pigsty, does most of the work. Pay for AIStor when you need vendor support for a cluster. RustFS, an Apache-2.0 server aimed at MinIO users, has no column because it is young: version 1.1 came out in December 2026.

Garage (AGPLv3, from the Deuxfleurs collective) is the maintained alternative for a small or medium cluster spread over several sites. It has no column because it has fewer of the features in the table. It keeps whole copies, normally three, so 1 TB of objects fills 3 TB of disk. It has no erasure coding, object versioning or storage classes. A read after a write is strong in its default mode.

Choose Ceph when object storage is one part of a larger private cloud. The same cluster then hands block volumes to virtual machines and a filesystem to a compute grid. It needs a dedicated operations team; a part-time team will struggle to run it.

Choose SeaweedFS when you have millions of small files, and their number, not their total size, is what your filesystem cannot handle. Set replication first, because the default keeps one copy.

For a single service on one server, files in a directory and a database table of their paths are often enough. Move on when a second server needs the same files.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Hand the client a signed link** — A user uploads a 2 GB video. Your service answers with a time-limited signed URL instead of accepting the bytes. The client sends the file straight to the store, so your servers never carry it. This is [Valet Key](../patterns/distributed/routing/valet-key.md), and every store here issues signed URLs.
- **Use the cloud's own store inside that cloud** — Your web shop runs on AWS, so its 2 TB of photos go to Amazon S3. The price already includes the copies that keep the data safe. Your team has no storage servers to keep running.
- **Write against the S3 interface** — Your invoice service stores its PDF files through the S3 interface. MinIO, Ceph, SeaweedFS and the XML API of Google Cloud Storage speak it too, so a move between them keeps your calls. You still change the endpoint and the keys, copy all the data, and test each S3 feature you use.
- **Price the exit before you fill the store** — You expect to store 50 TB. A full exit is free on request, but a partial move is not. At an illustrative 0.09 dollars per GB, moving nearly all of it costs about 4,500 dollars. Uploading every file to a second store lets you switch at once. At 0.02 dollars per GB, that costs 1,000 dollars monthly, more than the move by month 5. Do this only if a switch cannot wait.

### Bad
<!--meta polarity=bad-->

- **Stream every upload through your service** — Your service receives each 2 GB video and forwards it to the store. Every byte now crosses your servers twice, so your servers pay the bandwidth and hold the connection throughout.
- **Run your own store on rented cloud machines** — You keep 10 TB of backups in Ceph on AWS virtual machines. The cloud's disks are replicated already. Ceph writes its own copies on top, so you pay for redundancy twice. You also add a cluster that needs someone on call day and night.
- **Call each provider's interface straight from your code** — Your code must run on both S3 and Azure Blob. Every file call uses the provider's own interface, so each call needs two versions. Put one abstraction layer between your code and the store.
- **Modify an AGPL server before reading its license** — You patch MinIO, licensed AGPLv3, and offer it to customers as a hosted service. The license's network clause now obliges you to offer those users the complete source of your modified version, not only your changes. Calling an unmodified server from your code does not trigger it.

## Use cases
<!--meta block=usecases-->

- **Users upload photos or files from a browser or phone** — Your service issues a signed URL and the client writes to the store directly. Large uploads do not pass through your servers.
- **You need the S3 interface on your own hardware** — Run an S3-compatible server on your own machines or at the edge. MinIO's community repository was archived in 2026. Run the Silo fork, the commercial AIStor build, or another maintained server such as Garage.
- **Object storage is one part of a private cloud** — Choose Ceph when one cluster must also give block volumes to virtual machines. It can hand a filesystem to a compute grid too. A part-time team will struggle to run it.
- **Your code must run on more than one cloud** — Write against the S3 interface and put an abstraction layer in front of Azure. A move between S3-speaking stores then keeps your calls, but needs a new endpoint, new keys and a copy of the data. Only the Azure layer needs its own calls.
- **Your company can change cloud provider later** — A full exit is free on request, if you finish in time. AWS gives 180 days, but EU customers 30 by default. Azure usually gives 60, Google at least 30. A partial move pays by the gigabyte. If that costs too much, start with Cloudflare R2, which has no egress fee.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Prefer Managed Services](../principles/managed-services.md) — Rent-first rule behind the blob store choice
- [Valet Key](../patterns/distributed/routing/valet-key.md) — Every store here issues signed URLs, so clients upload and download directly and bytes skip your service.
- [Claim Check](../patterns/messaging/claim-check.md) — A claim check parks its large payload in one of these stores and passes only the key.

**Specializes**

- [Storage](../capabilities/storage.md) — Zooms in on the object tier of the storage capability and names the products behind it

**Implements**

- [Object Storage](../patterns/distributed/routing/object-storage.md) — Six products that provide this pattern off the shelf — three rented from a cloud, three you run yourself

<!-- relationships:end -->
