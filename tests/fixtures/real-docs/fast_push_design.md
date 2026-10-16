# 特性设计文档：BFS Fast Push 事件推送机制

<!--
AI 指示：
1. 本文档描述 MOS V8 中的事件推送机制（fast_push）。
2. 该文档既是人类评审的基准，也是驱动 AI 自动实施的指令集。
3. 严禁空谈方案，必须引用代码库中的核心逻辑文件绝对路径。
-->

## 0 设计元数据与基线分析

### 0.1 基础信息
| 属性 | 内容 | 备注 |
| :--- | :--- | :--- |
| **特性/项目名称** | BFS Fast Push 事件推送机制 | 多站点同步框架下的事件推送 |
| **关联模块/路径** | `src/rgw/` | RGW 公共模块 |
| **核心逻辑文件** | `cos_pubsub_zone_client.cc`, `cos_pubsub.h`, `rgw_pubsub_push.cc`, `rgw_clientmap_client.cc` | |
| **设计版本/作者** | V1.1 / Antigravity | 现有机制文档化 |

---

**角色建议 (Roles)**

| 角色 | 姓名 | 日期 | 备注 |
| :--- | :--- | :--- | :--- |
| **拟制人** | 叶腾飞 | 2026-02-26 | |
| **评审人** | [待用户填写] | | 产品/DE/测试/SE |
| **签发人** | [待用户填写] | | SE 或授权 DE |

---

**修订记录 (Revision History)**

| 版本 | 修改日期 | 修改人 | 修改内容 |
| :--- | :--- | :--- | :--- |
| V1.0 | 2026-02-26 | 叶腾飞 | 首次生成，基于现有代码分析 |
| V1.1 | 2026-02-26 | 叶腾飞 | 补充双路径机制、fast_push 参数、Zone 依赖说明 |

---

### 0.2 增量设计分析 (Incremental Analysis)

- **现有系统基线 (As-Is)**: Fast Push 是 MOS V8 已有的事件推送机制，基于多站点同步框架实现。
- **交叉影响分析**:
  - **依赖多站点同步配置**：必须配置 `tier_type=pubsub` 的 Zone
  - 与 ES、TimeIndex 等同步共享 bilog 基础设施
  - 通过 `push_event_func` 标志位控制推送行为
- **兼容性与演进**: 通过 `rgw_pubsub_push_period` 控制定时器周期，可动态调整推送延迟。

---

### 0.3 Topic 机制说明

Fast Push 基于 S3 事件通知的 Topic 机制工作：

| 概念 | 说明 | 数据结构 |
| :--- | :--- | :--- |
| **Topic** | 事件推送的目标配置，包含 endpoint 地址、订阅信息 | `cos_pubsub_topic_info` |
| **Notification** | Bucket 级别的事件过滤规则，绑定 Topic | `cos_pubsub_topic_filter` |
| **Destination** | 推送目标地址（HTTP/Kafka/AMQP） | `cos_pubsub_sub_dest.push_endpoints` |

**Topic 与同步机制的关系**：
- Topic 配置存储在 RGW 元数据中
- **但 Fast Push 功能依赖多站点同步的 Zone 配置**
- 需要配置 `tier_type=pubsub` 的 Zone 才能启用 Fast Push

---

### 0.4 关键前置条件：Zone Tier 配置

**重要**：Fast Push **不能独立于多站点同步之外单独运行**。

```cpp
// svc_zone.cc:239-241
if (z.tier_type == PUBSUB_TIER_TYPE) {   // "pubsub"
    has_pubsub_zone = true;
}
```

只有当 ZoneGroup 中存在 `tier_type = "pubsub"` 的 Zone 时，Fast Push 才能工作。

| 环境配置 | Fast Push 状态 |
| :--- | :--- |
| 多站点 + `tier_type=pubsub` | ✅ 可用 |
| 单站点无 pubsub tier | ❌ 禁用 |
| 单站点手动配置 pubsub tier | ✅ 理论上可用（非常规用法） |

---

## 1 需求与目标

### 1.1 背景与痛点

**业务背景**：
- S3 兼容系统需要支持事件通知机制，将对象操作事件推送到外部系统
- 传统多站点同步机制延迟较高，无法满足实时性要求高的场景
- 需要支持 HTTP Webhook、Kafka、AMQP 等多种推送协议

**痛点**：
- 传统 bilog 同步需要等待数据复制完成，延迟较高
- 需要一种更低延迟的推送机制，但仍保持 bilog 的可靠性

### 1.2 成功标准 (DoD)
| 维度 | 成功指标 (Success Metrics) | 验收方法 |
| :--- | :--- | :--- |
| **功能体验** | 支持 HTTP/Kafka/AMQP 推送 | 自动化测试 |
| **性能基准** | 推送延迟 < `rgw_pubsub_push_period` | 延迟监控 |
| **可靠性** | 推送失败支持重试（bilog 兜底） | 日志验证 |

---

## 2 方案选型与决策 (ADR)

### 2.1 双路径架构

Fast Push 采用**双路径架构**：直接推送路径 + Bilog 扫描兜底路径。

| 路径 | 触发方式 | 数据来源 | 延迟 | 可靠性 |
| :--- | :--- | :--- | :--- | :--- |
| **直接推送** | BFS 发送消息 | 内存队列 | 低 | 内存易丢失 |
| **Bilog 扫描** | 定时器扫描 | bilog 日志 | 较高 | 持久化保底 |

### 2.2 架构决策记录 (ADR)

**决策**：采用双路径架构，Fast Push 优先，Bilog 扫描兜底

**理由**：
1. 直接推送路径提供低延迟的事件通知
2. Bilog 扫描路径作为兜底，保证可靠性
3. 通过 `not_fast_push` 和 `push_failed` 标记避免重复推送

---

## 3 架构设计 (High-Level Design)

### 3.1 双路径架构图

```mermaid
flowchart TB
    subgraph WritePath["写入路径"]
        Client((客户端)) -->|PUT Object| RGW[RGW 服务]
        RGW -->|写入数据| BFS[BFS 存储]
        BFS -->|记录 bilog| Bilog[(bilog 日志)]
    end

    subgraph FastPath["Fast Push 直接路径 低延迟"]
        BFS -->|PUSBSUB_ENTRY_PUSH| Msg[消息发送]
        Msg --> HandleEntry[handle_pubsub_entry]
        HandleEntry --> MemQueue[内存队列]
        MemQueue --> Timer1[定时器触发]
        Timer1 --> Push1[推送事件]
        Push1 -->|成功| MarkSuccess[标记成功]
        Push1 -->|失败| MarkFailed[标记 push_failed]
    end

    subgraph BilogPath["Bilog 扫描路径 兜底"]
        Timer2[定时器触发] --> ScanBilog[扫描 bilog]
        ScanBilog --> CheckMark{检查标记}
        CheckMark -->|"fast_push 成功"| Skip[跳过]
        CheckMark-->|"未推送/失败"| RetryPush[重新推送]
        Skip --> UpdateMarker[更新 marker]
        RetryPush --> UpdateMarker
    end

    subgraph Track["状态追踪 cos_bilog_ts"]
        MarkSuccess --> Cache[(缓存)]
        MarkFailed --> Cache
        Cache --> CheckMark
    end
```

### 3.2 Use Case 场景
```mermaid
flowchart TD
    User((用户)) -->|PUT Object| RGW[RGW 服务]
    RGW -->|写入数据| BFS[BFS 存储]
    BFS -->|记录 bilog| Bilog[(bilog 日志)]
    BFS -.->|直接消息| FastPush[Fast Push]
    FastPush -->|推送事件| HTTP[HTTP Webhook]
    FastPush -->|推送事件| Kafka[Kafka 集群]
    Bilog -->|定时扫描兜底| FastPush
```

### 3.3 逻辑视图与组件划分

```mermaid
flowchart TB
    subgraph RGW["RGW 服务"]
        direction TB
        Request[请求处理] --> BFSWrite[BFS 写入]
        BFSWrite --> BilogRecord[记录 bilog]
    end

    subgraph BFS["BFS 存储"]
        direction TB
        Write[写入数据] --> Notify[发送 PUSBSUB_ENTRY_PUSH]
        Write --> LogBilog[记录 bilog]
    end

    subgraph FastPushModule["Fast Push 模块"]
        direction TB
        subgraph DirectPath["直接推送路径"]
            MsgQueue[消息接收] --> MemQueue[内存队列]
            MemQueue --> Timer1[定时器触发]
            Timer1 --> DirectPush[直接推送]
        end
        subgraph BilogPath["Bilog 扫描路径"]
            Timer2[定时器触发] --> ScanBilog[扫描 bilog]
            ScanBilog --> CheckStatus[检查推送状态]
            CheckStatus --> BilogPush[条件推送]
        end
        DirectPush --> UpdateCache[更新状态缓存]
        BilogPush --> UpdateCache
    end

    BFSWrite --> Write
    Notify --> MsgQueue
    LogBilog --> BilogRecord
```

### 3.4 核心组件说明

| 组件 | 职责 | 核心文件 |
| :--- | :--- | :--- |
| **ZonePubsubClient** | Fast Push 主控制器，管理定时器和队列 | [cos_pubsub_zone_client.cc](src/rgw/cos_pubsub_zone_client.cc) |
| **ClientMapManager** | 处理 BFS 发送的事件消息 | [rgw_clientmap_client.cc:1149](src/rgw/rgw_clientmap_client.cc#L1149) |
| **COSPubSub** | Topic/Notification 管理 API | [cos_pubsub.h](src/rgw/cos_pubsub.h) |
| **RGWPubSubEndpoint** | 推送端点抽象（HTTP/Kafka/AMQP） | [rgw_pubsub_push.cc](src/rgw/rgw_pubsub_push.cc) |
| **zone_queue** | 内存队列，存储待推送事件 | [cos_zone_client.h](src/rgw/cos_zone_client.h) |

### 3.5 环境依赖分析
- **资源支持**:
  - 内存：`zone_queue` 队列大小由 `rgw_pubsub_push_max_size` 控制
  - CPU：定时器协程占用
- **网络与软件**:
  - HTTP：需要访问外部 Webhook 地址
  - Kafka：需要 librdkafka 库支持
  - AMQP：需要 AMQP 库支持
- **Zone 配置**:
  - **必须**：ZoneGroup 中配置 `tier_type=pubsub` 的 Zone

---

## 4 核心流程与实施指令 (Implementation)

### 4.1 核心时序设计

#### 4.1.1 直接推送路径（Fast Push）

```mermaid
sequenceDiagram
    participant Client as 客户端
    participant RGW as RGW 服务
    participant BFS as BFS 存储
    participant Msg as 消息队列
    participant Queue as 内存队列
    participant Timer as 定时器
    participant Push as 推送模块
    participant Endpoint as 目标 Endpoint

    Client->>RGW: PUT Object 请求
    RGW->>BFS: 写入对象数据
    BFS->>BFS: 记录 bilog
    BFS-->>Msg: 发送 PUSBSUB_ENTRY_PUSH 消息
    BFS-->>RGW: 写入完成
    RGW-->>Client: 200 OK

    Msg->>Queue: handle_pubsub_entry 处理消息
    Note over Queue: 事件进入内存队列

    Timer->>Queue: 定时器触发，获取队列条目
    Queue-->>Push: 返回待推送事件
    Push->>Push: 匹配 Topic 配置
    Push->>Push: 过滤事件（类型/前缀）
    Push->>Endpoint: 推送事件消息
    Endpoint-->>Push: 推送结果

    alt 推送成功
        Push->>Push: 记录成功（不在 not_fast_push 中）
    else 推送失败
        Push->>Push: 记录到 push_failed 集合
    end
```

#### 4.1.2 Bilog 扫描路径（兜底）

```mermaid
sequenceDiagram
    participant Timer as 定时器
    participant Scan as Bilog 扫描
    participant Cache as 状态缓存
    participant Push as 推送模块
    participant Endpoint as 目标 Endpoint

    Timer->>Scan: 定时器触发
    Scan->>Scan: 读取 bilog 条目

    loop 每个 bilog 条目
        Scan->>Cache: 查询推送状态
        Cache-->>Scan: 返回 not_fast_push / push_failed

        alt fast_push 已成功（不在任何集合中）
            Scan->>Scan: 跳过该条目
        else fast_push 未推送或失败
            Scan->>Push: 执行推送
            Push->>Endpoint: 推送事件消息
            Endpoint-->>Push: 推送结果
        end
    end

    Scan->>Scan: 更新 marker 位置
```

### 4.2 状态追踪数据结构

```cpp
// cos_zone_client.h - 推送状态追踪
struct cos_bilog_ts {
    uint64_t ts;                           // 时间戳
    uint64_t start_ts;                     // 启动时间戳
    std::set<string> not_fast_push;        // 未通过 fast_push 推送的 topic
    std::set<string> push_failed;          // fast_push 推送失败的 topic
};
```

**字段说明**：
- `not_fast_push`：Topic 配置了 `fast_push=false`，或因其他原因未参与直接推送
- `push_failed`：尝试了 fast_push 但推送失败的 topic

**Bilog 扫描时的判断逻辑**：
```cpp
// cos_pubsub_zone_client.cc:1337-1344
if (find_in_cache[topic_cfg.name]) {
    auto find_topic = find_entry_ts.not_fast_push.find(topic_cfg.name);
    auto find_failed_topic = find_entry_ts.push_failed.find(topic_cfg.name);

    // 如果 fast_push 成功了（两个集合都没有该 topic），就跳过
    if (find_topic == find_entry_ts.not_fast_push.end() &&
        find_failed_topic == find_entry_ts.push_failed.end()) {
        continue;  // fast_push 已成功，跳过
    }
}
```

### 4.3 fast_push 参数控制

`fast_push` 是 **Topic 级别**的配置，控制该 Topic 是否参与直接推送路径。

#### 4.3.1 数据结构

```cpp
// cos_pubsub_types.h
struct cos_pubsub_sub_dest {
    std::set<std::string> push_endpoints;
    std::string push_endpoint;
    std::string push_endpoint_args;
    std::string arn_topic;
    bool fast_push = false;   // 是否启用 fast_push 直接推送，默认 false
    bool full_push = false;
};
```

#### 4.3.2 创建 Topic 时设置

```cpp
// rgw_rest_pubsub.cc:71
s->info.args.get_bool("fast-push", &(dest.fast_push), false);  // 默认 false
```

#### 4.3.3 API 调用示例

```bash
# 创建 Topic 时启用 fast_push（参与直接推送）
PUT /?Action=CreateTopic&Name=my-topic&push-endpoint=http://webhook.example.com/notify&fast-push=true

# 创建 Topic 时不启用 fast_push（仅走 bilog 扫描）
PUT /?Action=CreateTopic&Name=my-topic&push-endpoint=http://webhook.example.com/notify&fast-push=false
```

#### 4.3.4 行为差异

| fast_push 值 | 直接推送路径 | Bilog 扫描路径 | 说明 |
| :--- | :--- | :--- | :--- |
| `true` | ✅ 参与 | ✅ 兜底 | BFS 写入时直接发消息，快速推送 |
| `false`（默认） | ❌ 不参与 | ✅ 唯一路径 | 只能通过 bilog 扫描推送，延迟较高 |

#### 4.3.5 代码判断逻辑

```cpp
// cos_pubsub_zone_client.cc:869-873
if (!topic_cfg.dest.fast_push) {
    ldppx_dout(this, log_level_10) << "INFO: topic not fast push: " << topic_cfg.name;
    match_topics_not_fast_push.insert(topic_cfg.name);  // 记录到 not_fast_push 集合
    continue;  // 不参与 fast_push 直接推送
}
```

### 4.4 直接推送入口

```cpp
// rgw_clientmap_client.cc:1149 - 处理 BFS 发送的事件消息
void ClientMapManager::handle_pubsub_entry(bufferlist& val) {
    list<client_entry> queues;
    // 解析消息
    ::decode(queues, entry_bl);

    for (auto entry : queues) {
        if (entry.entry.type == BFS_PUBSUB_ENTRY) {
            PubsubNotifyMsg tem(entry.entry.data);
            bfs_pubsub_entry tem_entry;
            tem_entry.init(tem.ts, tem.start_ts, ..., tem.name, ...);
            tem_queues[hashNum].push_back(tem_entry);
        }
    }

    // 添加到内存队列
    for (auto& zone : pubsub_zones) {
        for (auto& entry : tem_queues) {
            zone.second->queues[num]->add_entrys(put_queue, bucket_nums[num]);
            zone.second->queues[num]->bfs_timer.cancel();  // 立即触发定时器
        }
    }
}
```

### 4.5 数据模型设计

#### 4.5.1 bilog 条目结构

```cpp
// cos_bi_log_entry - bilog 条目
struct cos_bi_log_entry {
    std::string id;           // 条目 ID (ts-start_ts 格式)
    uint64_t ts;              // 时间戳
    uint64_t start_ts;        // 启动时间戳
    std::string full_path;    // 完整路径
    std::string object;       // 对象名
    std::string tag;          // 对象标签 (fh key)
    uint32_t event;           // 事件类型
    // ... 其他字段
};
```

#### 4.5.2 Topic 配置结构

```cpp
// cos_pubsub_topic_info - Topic 信息
struct cos_pubsub_topic_info {
    std::string name;                    // Topic 名称
    cos_pubsub_sub_dest dest;            // 推送目标
    std::string opaque_data;             // 透传数据
    std::string arn_topic;               // ARN 标识
};

// cos_pubsub_topic_filter - 事件过滤规则
struct cos_pubsub_topic_filter {
    cos_pubsub_topic_info topic;         // Topic 信息
    rgw::notify::EventTypeList events;   // 关注的事件类型
    OptionalCOSFilter s3_filter;         // S3 过滤规则（前缀/后缀）
};
```

### 4.6 事件类型映射

Fast Push 支持的事件类型由 `RGWOp` 子类决定：

| RGWOp 类 | 事件类型 | 说明 |
| :--- | :--- | :--- |
| `RGWPutObj_ObjStore_S3` | `ObjectCreated:Put` | PUT Object |
| `RGWPostObj_ObjStore_S3` | `ObjectCreated:Post` | POST Object |
| `RGWCopyObj_ObjStore_S3` | `ObjectCreated:Copy` | Copy Object |
| `RGWCompleteMultipart_ObjStore_S3` | `ObjectCreated:CompleteMultipartUpload` | 完成分片上传 |
| `RGWDeleteObj_ObjStore_S3` | `ObjectRemoved:Delete` | DELETE Object |
| `RGWDeleteMultiObj_ObjStore_S3` | `ObjectRemoved:Delete` | 批量删除 |

### 4.7 事件过滤逻辑

Fast Push 在推送前进行两级过滤：

#### 4.7.1 事件类型过滤

```cpp
// cos_pubsub_zone_client.cc - pubsub_match()
static bool pubsub_match(const rgw::notify::EventTypeList& events,
                         rgw::notify::EventType event) {
    if (events.empty()) {
        return true;  // 空列表表示匹配所有事件
    }
    for (const auto& e : events) {
        if (e == event) {
            return true;
        }
    }
    return false;
}
```

#### 4.7.2 Key 过滤（前缀/后缀/正则）

```cpp
// cos_pubsub_types.h - COSFilter::match()
struct COSFilter {
    std::string prefix;      // 前缀匹配
    std::string suffix;      // 后缀匹配
    std::string regex;       // 正则匹配

    bool match(const std::string& key) const;
};
```

### 4.8 Endpoint 类型判断

通过 URL schema 区分不同类型的推送端点：

```cpp
// rgw_pubsub_push.cc - get_schema()
static schema_t get_schema(const std::string& endpoint) {
    std::string schema = endpoint.substr(0, pos);

    if (schema == "http" || schema == "https") {
        return WEBHOOK_SCHEMA;
    } else if (schema == "kafka") {
        return KAFKA_SCHEMA;
    } else if (schema == "amqp") {
        return AMQP_SCHEMA;
    }
    return WEBHOOK_SCHEMA;
}
```

**支持的 Endpoint 格式**：
- HTTP: `http://webhook.example.com/notify` 或 `https://webhook.example.com/notify`
- Kafka: `kafka://kafka-broker:9092/topic`
- AMQP: `amqp://amqp-server:5672/queue`

### 4.9 类结构

```mermaid
classDiagram
    class ZonePubsubClient {
        +vector~pubsub_zone_queue~ queues
        +process_bfs_queue_put_file()
        +inc_sync_bfs_pubsub()
        +list_bilog()
    }

    class ClientMapManager {
        +handle_pubsub_entry()
        +pubsub_task
    }

    class COSPubSub {
        +RGWRadosStore* store
        +get_bucket() BucketRef
        +create_topic()
        +get_topic()
    }

    class RGWPubSubEndpoint {
        <<interface>>
        +send()
        +create()
    }

    ClientMapManager --> ZonePubsubClient : 管理
    ZonePubsubClient --> COSPubSub : 使用
    ZonePubsubClient --> RGWPubSubEndpoint : 推送
    RGWPubSubEndpoint <|-- RGWPubSubHTTPEndpoint
    RGWPubSubEndpoint <|-- RGWPubSubKafkaEndpoint
```

---

## 5 生命周期与可靠性

### 5.1 启动流程

```mermaid
flowchart TD
    Start[RGW 启动] --> CheckZone{"have_pubsub_zone?"}
    CheckZone -->|否| End[Fast Push 禁用]
    CheckZone -->|是| CreateClient[创建 ZonePubsubClient]
    CreateClient --> InitQueues[初始化内存队列]
    InitQueues --> StartTimers[启动定时器协程]
    StartTimers --> Wait[等待事件]
```

> **说明**：`have_pubsub_zone()` 检查 ZoneGroup 中是否存在 `tier_type=pubsub` 的 Zone

### 5.2 推送可靠性

Fast Push 通过双路径保证可靠性：

| 场景 | 直接推送路径 | Bilog 扫描路径 | 最终结果 |
| :--- | :--- | :--- | :--- |
| 直接推送成功 | ✅ | 跳过（检测到成功） | ✅ 成功 |
| 直接推送失败 | ❌ | ✅ 重试 | ✅ 成功（延迟） |
| 内存队列丢失 | - | ✅ 从 bilog 恢复 | ✅ 成功（延迟） |
| Topic fast_push=false | 跳过 | ✅ 推送 | ✅ 成功（延迟） |

### 5.3 并发控制

- **队列分片**：多个队列 (`queues`) 并行处理，提高吞吐
- **协程锁**：`CoroSharedMutex` 保护队列访问
- **限流机制**：`tokens_waiter` 控制并发推送数量

---

## 6 可观测性与配置

### 6.1 配置项

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `rgw_pubsub_push_period` | 1000 | 定时器周期 (毫秒) |
| `rgw_pubsub_push_max_size` | 1000 | 队列最大条目数 |
| `rgw_pubsub_push_queue_num` | - | 队列分片数量 |
| `rgw_sync_list_bilog_num` | 1000 | 单次扫描 bilog 数量 |
| `rgw_sync_max_run_num` | 10000 | 单轮处理最大事件数 |

### 6.2 日志埋点

| 日志级别 | 位置 | 说明 |
| :--- | :--- | :--- |
| 0 | `process_bfs_queue_put_file` | 推送开始/结束 |
| 0 | `handle_pubsub_entry` | 接收 BFS 消息 |
| 10 | `fast_push 判断` | Topic 是否参与 fast_push |
| 20 | `pubsub_match` | 事件过滤详情 |

### 6.3 监控指标

建议添加 Prometheus 指标：
- `rgw_pubsub_events_total`：推送事件总数
- `rgw_pubsub_events_failed`：推送失败数
- `rgw_pubsub_fast_push_total`：fast_push 直接推送数
- `rgw_pubsub_bilog_push_total`：bilog 扫描推送数
- `rgw_pubsub_latency_seconds`：推送延迟直方图
- `rgw_pubsub_queue_size`：队列当前大小

---

## 7 关键限制

### 7.1 依赖多站点同步配置

**重要**：Fast Push **不能独立于多站点同步之外单独运行**。

```
前置条件：ZoneGroup 中必须配置 tier_type=pubsub 的 Zone
```

所有 Fast Push 相关代码都检查 `have_pubsub_zone()`：

```cpp
// rgw_rados.cc:1237-1240
if (svc.zone->have_pubsub_zone()) {
    client_manager->pubsub_task.add_entry(data);
}

// rgw_sal_common.cc:760-762
if (this->p_rados->svc.zone->have_pubsub_zone()) {
    zone_tier_flag = zone_tier_flag | ROLE_PUSBSUB;
}
```

### 7.2 延迟特性

| 路径 | 最小延迟 | 最大延迟 |
| :--- | :--- | :--- |
| **直接推送** | 消息传输 + 定时器触发 | `rgw_pubsub_push_period` |
| **Bilog 扫描** | `rgw_pubsub_push_period` | 定时器周期 + bilog 扫描 + 推送 |

### 7.3 内存限制

- 直接推送路径依赖内存队列
- 队列大小受 `rgw_pubsub_push_max_size` 限制
- 超出限制的事件只能依赖 bilog 扫描恢复

---

## 8 设计自检 Checklist

| 序号 | 检查项目 | 说明 | 状态 |
| :-- | :--- | :--- | :--- |
| 1 | 规格与并发 | 队列分片、协程锁保护 | ✅ |
| 2 | 数字精度 | 时间戳使用 uint64_t | ✅ |
| 3 | 内存安全 | 队列大小受限，bilog 兜底 | ✅ |
| 4 | 安全性 | 无硬编码凭据 | ✅ |
| 5 | 可靠性 | 双路径保证，bilog 持久化 | ✅ |
| 6 | Zone 依赖 | 明确说明多站点同步依赖 | ✅ |

---

## 附录 A：核心文件索引

| 文件 | 职责 |
| :--- | :--- |
| [cos_pubsub_zone_client.cc](src/rgw/cos_pubsub_zone_client.cc) | Fast Push 主逻辑、bilog 扫描 |
| [rgw_clientmap_client.cc:1149](src/rgw/rgw_clientmap_client.cc#L1149) | handle_pubsub_entry 直接推送入口 |
| [cos_pubsub.h](src/rgw/cos_pubsub.h) | Topic/Notification API |
| [cos_pubsub_types.h](src/rgw/cos_pubsub_types.h) | 数据结构定义（含 fast_push 字段） |
| [cos_zone_client.h](src/rgw/cos_zone_client.h) | 队列、cos_bilog_ts 状态追踪 |
| [rgw_pubsub_push.cc](src/rgw/rgw_pubsub_push.cc) | Endpoint 推送实现 |
| [rgw_rest_pubsub.cc:71](src/rgw/rgw_rest_pubsub.cc#L71) | fast-push 参数解析 |
| [svc_zone.cc:239](src/rgw/services/svc_zone.cc#L239) | have_pubsub_zone 判断逻辑 |
| [rgw_rados.cc:1237](src/rgw/rgw_rados.cc#L1237) | PUSBSUB_ENTRY_PUSH 命令处理 |
| [cos_event_type.h](src/api/cos_event_type.h) | 事件类型定义 |
