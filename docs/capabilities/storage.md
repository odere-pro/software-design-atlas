---
title: Storage
description: "Object, block, file and archive — what each is for, and what every cloud calls it"
area: capabilities
owner: Oleksandr Derechei
tags: [persistence, durability, data-access, cloud]
status: stable
aliases: [cloud storage, blob storage, object vs block vs file storage, S3 vs EBS vs EFS, archive storage]
solves: [I do not know whether to put these uploads in the database or somewhere else, "our storage bill is mostly egress and requests, not gigabytes", I know the AWS storage service but not what it is called on Azure or Google Cloud, we moved to archive storage and it got more expensive, my API is streaming large file uploads through the application server]
asks: ["How do I choose between a bucket, an attached disk and a shared network drive for my cloud application?", "Which cloud products keep data as blobs, raw disks or shared folders, and what does each provider call them?", "Where in the cloud should I keep my photos, videos and old files?", "What are the Azure and Google equivalents of S3, EBS, EFS and Glacier, and how do retrieval fees compare?"]
---

# Storage

Four shapes of managed storage: object, block, file and archive. This page says what each one is for, what each cloud calls it, and which of them come with the patterns already built.

## What the cloud gives you here
<!--meta block=description-->

Every cloud sells four shapes of storage, and the shape you pick decides the API you write against. [Object storage](../patterns/distributed/routing/object-storage.md) is whole blobs by key over HTTP. Block is a raw device that one machine normally mounts. File is a directory tree many machines mount. Archive is object storage priced for data you almost never read. Redundancy scope and access control have no one-to-one match between clouds.
## Explained
<!--meta block=explain-->

Choose the shape by who writes the data, and how. One writer that updates the middle of a file calls for block. Many machines that share one filesystem call for shared file storage. Put everything else in object storage, which grows without a resize on every cloud and charges for the bytes you store. How far apart the copies must be sets the redundancy scope, and the last cost below shows why its name misleads. Object storage also charges for each request and for egress, the data that leaves the cloud.

- **Request and egress fees can pass the storage fee** Write fewer, larger objects, and cache repeated reads.
- **Cold tiers charge to read** They also bill a minimum storage time, so data that you often re-read can cost more there.
- **Redundancy names mislead** A second-region copy is sometimes readable at once and sometimes only after failover, so map by what you can read.

**Example.** You store 1 million objects of 4 KB each, 4 gigabytes (GB) in all. S3 Standard in the us-east-1 region costs 0.005 dollars per 1,000 write requests and 0.023 dollars per GB-month. Writing them costs 5 dollars, while a month of storage costs about 0.09. Packing them into 1,000 files of 4 megabytes (MB) makes 1,000 writes, or 0.005 dollars. The cost is an index: a read of one record now fetches a byte range of a larger file.

## The capabilities
<!--meta block=capabilities-->

- **[Object storage](../patterns/distributed/routing/object-storage.md)** — A flat keyspace of whole blobs behind an HTTP API. By default a write replaces the whole object, and a folder is only a part of its name. Use it first for user uploads and batch output, and for large values that a database row can point at.
- **Block storage** — A raw virtual disk that a machine formats and mounts as a filesystem. It attaches to one machine by default. Some disk types attach to several, but an ordinary filesystem is not safe with more than one writer. A database that you run yourself usually sits on it, because you can provision its IOPS (input/output operations per second) and throughput.
- **Ephemeral local disk** — Storage physically attached to the host your instance runs on. No network sits in the path, so latency is low. Expect to lose the data when the instance stops or its host fails. Keep scratch space, spill files and caches there, never the only copy of anything.
- **Shared file storage** — One directory tree that many machines mount at the same time, with the file semantics an unmodified application already expects. Use it when you move software to the cloud that you cannot rewrite; write new software against object storage instead.
- **Parallel file system** — Shared file storage that stripes each file across many servers, for jobs where hundreds of readers hit one dataset at once. Use it for training runs and high-performance computing (HPC).
- **Access tiers** — The same object, priced by how often you expect to read it. A colder tier costs less at rest and more to read. Some archive tiers answer in milliseconds, and others need hours to restore an object first. So a tier is cheaper only if your guess about future reads was right.
- **Lifecycle rules** — A policy that moves or deletes objects at a set age, for a whole bucket or one key prefix. You run nothing. Without a rule, or a tier that moves objects by how often they are read, data stays in the tier you wrote it to.
- **[Delegated access](../patterns/distributed/routing/valet-key.md)** — A signed, time-limited URL that lets a client read or write one object directly. The client needs no credentials of its own. Your API hands out a link instead of streaming a 2 GB upload.
- **Redundancy scope** — How far apart the copies are: one building, several buildings in one metro, or two regions. It decides which failure your data survives, and providers use different words for the same scope.
- **Bulk transfer** — A way to bring in a large existing dataset. It goes over the network on a managed schedule, or on physical drives that you ship or carry to the provider. Drives win only over a slow link. At full line rate, 100 terabytes (TB) crosses 10 Gbps in about a day, but 100 Mbps in about three months.
- **Managed backup** — Policy-driven point-in-time copies across many resource types, with retention and restore handled for you. Replication is not backup: it copies a bad overwrite to the other region too, and on some settings a deletion.

## What each cloud calls it
<!--meta block=mapping-->

| Capability | AWS | Azure | Google Cloud | Open source |
| --- | --- | --- | --- | --- |
| Object storage | Amazon S3 | Azure Blob Storage | Cloud Storage | Ceph, [MinIO](../comparisons/object-stores.md) (community repository archived in 2026, no longer maintained) |
| Block storage, one virtual machine (VM) | Amazon EBS | Azure managed disks | Persistent Disk, Hyperdisk | Ceph RBD (RADOS Block Device) |
| Ephemeral local disk | EC2 instance store | VM temporary disk (some VM sizes have none) | Local SSD | OpenStack Nova ephemeral disk, on a local backing store |
| Shared file storage, Network File System (NFS) | Amazon EFS | Azure Files, on SSD shares (HDD in preview) | Filestore | Linux NFS server |
| Shared file storage, SMB | FSx for Windows File Server | Azure Files | Google Cloud NetApp Volumes | Samba |
| Parallel file system | FSx for Lustre | Azure Managed Lustre | Google Cloud Managed Lustre | Lustre |
| Infrequent-access tier | S3 Standard-IA | Blob cool tier | Nearline | Ceph RADOS Gateway storage class, on a cheaper pool that you run |
| Cold tier | S3 Glacier Instant Retrieval | Blob cold tier | Coldline | Ceph RADOS Gateway storage class, on a cheaper pool that you run |
| Archive tier | S3 Glacier Deep Archive (hours to restore) | Blob archive tier (up to 15 hours to restore an object under 10 GB) | Archive (reads in milliseconds) | no direct open-source equivalent |
| Lifecycle rules | S3 Lifecycle | Blob lifecycle management | Object Lifecycle Management | Ceph RADOS Gateway lifecycle |
| Delegated access URL | pre-signed URL | shared access signature | signed URL | Ceph RADOS Gateway presigned URLs |
| Cross-region object copies | S3 Cross-Region Replication | Blob object replication; GRS and GZRS (readable only after failover) | dual-region and multi-region buckets | Ceph RADOS Gateway multisite |
| Offline transfer | AWS Data Transfer Terminal: you bring the drives, Enterprise Support customers only (Snowball Edge closed to new customers in November 2025) | Azure Data Box | Transfer Appliance | no direct open-source equivalent |
| Online bulk transfer | AWS DataSync | Azure Storage Mover | Storage Transfer Service | rclone |
| Managed backup | AWS Backup | Azure Backup | Backup and DR Service | Restic, BorgBackup (files only; you schedule the runs) |
| Malware scanning of uploaded objects | Amazon GuardDuty Malware Protection for S3 | Microsoft Defender for Storage malware scanning | no first-party equivalent (Google documents a ClamAV pipeline that you deploy) | ClamAV (the scanner only; you build the trigger) |

## Choosing between them
<!--meta block=choosing-->

Start from object storage and justify anything else. It grows without a resize on every cloud, and it charges for the bytes you store. Move off it if one process must write into the middle of a file, or if you cannot change the software that writes.

| If you need… | Choose | Because |
| --- | --- | --- |
| Somewhere to put uploads, exports, backups, logs | Object storage | Grows without a resize, and a browser can read it with a signed URL |
| A disk under a database you run yourself | Block storage | In-place writes, IOPS you can provision, and data that stays when the machine stops |
| Scratch space for a shuffle or a spill file | Ephemeral local disk | Low latency, and you can compute the data again if a stop erases it |
| Legacy software that must see a POSIX path | Shared file storage | The software runs without a rewrite |
| Hundreds of readers on one training dataset | Parallel file system | Stripes each file across servers, so total read throughput grows with the servers |
| Bytes served to users worldwide | Object storage plus a [content delivery network (CDN)](../patterns/distributed/routing/cdn.md) | Repeat reads stop at the cache, so you pay its delivery fee and not the origin fees |
| Seven-year retention that almost nobody reads | Archive tier plus lifecycle rules | Low price at rest, and few reads mean few retrieval fees |

A colder tier can raise the bill, because it adds a retrieval fee and a minimum storage time. The first bad example below shows a lifecycle rule that does this. Measure how often the data is read before you add a rule. Then watch the retrieval and early-deletion charges on the bill.

The bill for object storage is often not for storage. Request charges dominate when objects are small, as the example above shows. Egress often dominates when many users download the data. For a large archive that nobody reads, storage itself is the main charge. Pack small files into larger ones before you write them, and put a CDN in front of repeated reads.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pack small records into larger objects.** — You have 1 million records of 4 KB each. Pack them into 1,000 files of 4 MB, and you pay for 1,000 write requests instead of 1 million. Keep an index of each record's offset, so that a read can fetch only its byte range.
- **Put a cache in front of user-facing reads.** — A media service keeps the origin copy of each image in object storage. Users read it through a content delivery network. If the edge answers 95 of every 100 reads, the origin serves and charges for only 5. The network charges for its own delivery, so compare the two prices first.
- **Hand the client a signed, time-limited URL.** — A client has a 2 GB video to upload. The backend signs a URL that is valid for 15 minutes, and the client writes the file straight to the bucket. Your servers never carry the 2 GB. A leaked link works until it expires, so keep the lifetime short.
- **Give a single in-place writer a block disk.** — You run a PostgreSQL server. It updates 8 KB pages in the middle of its data files. That calls for block storage, because an ordinary object write replaces the whole object. Uploads, backups and logs on the same system stay on object storage.

### Bad
<!--meta polarity=bad-->

- **Demote data to a cold tier, then read it back.** — A rule moves 1 TB of reports to a cold tier. Finance reads all of them every month. In the us-east-1 region, S3 Standard costs 0.023 dollars per GB-month. S3 Glacier Instant Retrieval costs 0.004, plus 0.03 per GB read. The cold tier then costs 34 dollars a month, against 23.
- **Trust the redundancy name on the label.** — A team on Azure picks geo-redundant storage (GRS) and assumes that reads survive a regional outage. The second copy is not readable until a failover completes, so reads stop. Read-access GRS keeps that copy readable, and a Google Cloud dual-region bucket needs no failover.
- **Write one tiny object per event.** — A logger writes 1 million events of 4 KB a day, each as its own object. At 0.005 dollars per 1,000 writes, that costs 5 dollars a day, or 150 in a 30-day month. Packed into files of 4 MB, the same events need 1,000 writes a day, or 0.15 dollars a month. Pack events before you write them, and index each event's offset.
- **Keep user uploads on a block disk.** — An app writes uploaded files to a disk mounted on one server. Traffic then needs a second server, but two servers cannot safely share that disk's ordinary filesystem. Someone must also grow the disk each time it fills. Write uploads to object storage. If you cannot change the app's file calls, mount shared file storage instead.

## Use cases
<!--meta block=usecases-->

- **A message is too large for the queue.** — An insurer queues scanned claims of 8 MB each. Amazon SQS accepts at most 1 MiB in a message. Write each scan to object storage and send only its key, a short string. The consumer fetches the scan when it needs it.
- **Uploaded files arrive from untrusted users.** — Land each upload in a separate bucket and scan it there. Let other services read an object only after the scan marks it clean. AWS and Azure sell this scan. On Google Cloud you build it, for example with ClamAV. A scan can miss a new threat.
- **Records must be kept for years but are almost never read.** — Move them to the archive tier with a lifecycle rule. To stop any delete, lock them with S3 Object Lock in compliance mode, a locked Azure immutability policy or Google Cloud Bucket Lock. Reads must be rare: each pays a retrieval fee, and some tiers take hours.
- **Many machines need the same directory tree.** — Twelve render machines open the same project folder by path, in software that you cannot change. They need shared file storage. An ordinary filesystem on a block disk is not safe with several writers. Object storage has no real directories by default.
- **The data must survive the loss of a region.** — Choose a redundancy scope that copies to a second region. Then check whether that copy is readable at once or only after failover, because the answer sets how long reads stay down. The copy is asynchronous, so plan to lose the most recent writes.

## What does not port
<!--meta block=portability-->

- **Redundancy scope hides behind similar words**: Azure locally redundant storage (LRS) keeps every copy in one datacenter. S3 Standard spreads them across at least three Availability Zones, and a Google Cloud regional bucket across at least two zones. A move to LRS loses the protection against a datacenter failure.
- **A cross-region copy is not always a readable copy**: Azure geo-redundant storage (GRS) gives you a second-region copy you can read only after a failover. The read-access variant of GRS lets you read it at any time. S3 Cross-Region Replication writes to a second bucket that you can read directly. A Google Cloud dual-region bucket serves reads from the region that still works. A recovery plan that assumes the read-access variant and runs on plain GRS fails on the day of the outage.
- **Delegated-access URLs differ in lifetime and revocation**: an S3 pre-signed URL and a Google Cloud V4 signed URL last 7 days at most. On AWS, a URL signed with temporary credentials stops when they expire, which can be sooner. An Azure user delegation signature also ends within 7 days, but a service signature can last for years. To cancel an Azure service signature early, use the stored access policy that you issued it under. Without one, you must change the account key. On AWS and Google Cloud you disable the credential or key that signed the URL, which ends its other URLs too.
- **Access control has different layers on each cloud**: S3 evaluates the bucket policy together with the identity policies. Azure Storage adds a firewall on the account, which lets every network in until you set rules. Google Cloud has optional IP filtering on a bucket. Each can deny a request that the identity policy allowed. List the ways a request can be denied, not only the ways it is allowed.
- **Not every disk type can boot**: Azure Ultra Disk and Premium solid-state drive (SSD) v2 cannot be the operating system disk. Google Cloud Hyperdisk Extreme cannot boot a machine. On AWS, SSD volumes can boot and the current hard-disk types, st1 and sc1, cannot. An image that assumed one volume type can need a second volume just to start, so check before you size the disks.
- **Tier names do not line up**: S3 Glacier Deep Archive restores within about 12 hours, or 48 at the cheaper bulk speed. Azure's archive tier takes up to 15 hours at standard priority for an object under 10 GB, and longer for bulk restores. Google Cloud's Archive class answers in milliseconds. The minimum storage time is 180 days on Azure archive and S3 Glacier Deep Archive, and 365 days on Google Cloud Archive. Match tiers on retrieval time and minimum duration, never on the name.
- **Egress pricing ties you in while you stay**: all three clouds waive the transfer fee when you leave. You must apply first and meet the terms. The waiver does not cover everyday traffic, so a design that reads one cloud's data from another normally pays egress on each read. In European regions, Google Cloud Data Transfer Essentials is free at present for such traffic within one company, once you configure it.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [CDN](../patterns/distributed/routing/cdn.md) — Object storage holds the origin copy. A content delivery network (CDN) answers repeat reads, so you pay its delivery fee and not origin egress each time.
- [Observability Platform](./observability-platform.md) — Log archives and exports land here as cheap long-term telemetry
- [Compute](./compute.md) — Block and local disks attach to its virtual machines.

**Generalizes**

- [Object stores](../comparisons/object-stores.md) — The object-tier product decision, argued store by store.

**Implements**

- [Object Storage](../patterns/distributed/routing/object-storage.md) — Every cloud's object store is this pattern sold as a service: buckets and keys. You keep the reference in your database.
- [Valet Key](../patterns/distributed/routing/valet-key.md) — Signed, time-limited URLs are the built-in valet key — the client reads or writes the object directly.
- [Replication](../patterns/distributed/coordination/replication.md) — Redundancy scope is replication as a setting: one building, one metro, or a second region.
- [Claim Check](../patterns/messaging/claim-check.md) — The store that holds the large payload while the message carries only its key.
- [Quarantine](../patterns/security/quarantine.md) — A managed malware scan reports a result for each uploaded object and can tag it. Your access policy keeps readers away until the tag says clean.
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — A lifecycle rule is a managed sweeper: it deletes objects past a set age, and on AWS and Google Cloud also unfinished uploads. Azure removes uncommitted blocks itself after a week.

<!-- relationships:end -->
