# 特性设计文档：RGW Fast Push 事件推送机制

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
| **特性/项目名称** | MOS V8支持操作事件消息推送到HTTP接口 | 实现说明 |
| **关联模块/路径** | `src/rgw/` | RGW 公共模块 |
| **核心逻辑文件** | `cos_pubsub_zone_client.cc`, `cos_pubsub.h`, `rgw_pubsub_push.cc`, `rgw_clientmap_client.cc` | |
| **设计版本/作者** | V1.5 / 叶腾飞 | 现有机制文档化 |

---

**角色建议 (Roles)**

| 角色   | 姓名                                         | 日期       |
| :--- | :--- | :--- |
| 拟制人 | 叶腾飞                                       | 2026-02-26 |
| 评审人 | 文刘飞、傅金地、陈伟杰、何涛、冉忠庚、郑钟豪 | 2026-02-27 |
| 签发人 | 傅金地                                       | 2026-02-27 |

---

**修订记录 (Revision History)**

| 版本 | 修改日期 | 修改人 | 修改内容 |
| :--- | :--- | :--- | :--- |
| V1.0 | 2026-02-26 | 叶腾飞 | 首次生成，基于现有代码分析 |
| V1.1 | 2026-02-26 | 叶腾飞 | 补充双路径机制、fast_push 参数、Zone 依赖说明 |
| V1.2 | 2026-02-27 | 叶腾飞 | 新增重试队列机制，支持指数退避重试 |
| V1.3 | 2026-02-27 | 叶腾飞 | 增加指标统计设计，标注待实现功能【新增】 |
| V1.4 | 2026-02-27 | 叶腾飞 | 完善Prometheus查询表达式，增加告警规则和Grafana面板配置 |
| V1.5 | 2026-02-27 | 叶腾飞 | 区分Perf Counter和Prometheus Exporter两套指标系统 |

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

### 3.1 三路径架构图（含重试队列）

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
        Push1 -->|失败| RetryQueue[加入重试队列]
    end

    subgraph RetryPath["重试队列路径 指数退避"]
        RetryQueue[重试队列] --> WaitRetry[等待重试间隔]
        WaitRetry --> RetryPush[重新推送]
        RetryPush -->|成功| MarkSuccess
        RetryPush -->|失败| CheckRetry{"重试次数 < N?"}
        CheckRetry -->|是| IncRetry[重试计数+1]
        IncRetry --> RetryQueue
        CheckRetry -->|否| MarkFailed[标记 push_failed]
    end

    subgraph BilogPath["Bilog 扫描路径 最终兜底"]
        Timer2[定时器触发] --> ScanBilog[扫描 bilog]
        ScanBilog --> CheckMark{检查标记}
        CheckMark -->|"fast_push 成功"| Skip[跳过]
        CheckMark -->|"未推送/失败"| FinalRetry[重新推送]
        Skip --> UpdateMarker[更新 marker]
        FinalRetry --> UpdateMarker
    end

    subgraph Track["状态追踪 cos_bilog_ts"]
        MarkSuccess --> Cache[(缓存)]
        MarkFailed --> Cache
        Cache --> CheckMark
    end
```

> **架构说明**：
> - **新增**重试队列路径（RetryPath）【新增】
> - 直接推送失败后进入重试队列，不影响主队列
> - 重试队列独立处理，支持指数退避重试
> - 重试次数用尽后标记 `push_failed`，等待 bilog 兜底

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
| **PubSubRetryQueue** | 重试队列，存储推送失败待重试的事件【新增】 | [cos_pubsub_retry_queue.h](src/rgw/cos_pubsub_retry_queue.h)【新增】 |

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

#### 4.1.3 重试队列路径（指数退避）

```mermaid
sequenceDiagram
    participant MainQ as 主队列推送
    participant RetryQ as 重试队列
    participant Timer as 重试定时器
    participant Push as 推送模块
    participant Endpoint as 目标 Endpoint
    participant Failed as push_failed 标记

    MainQ->>Push: 推送事件
    Push->>Endpoint: 发送请求
    Endpoint-->>Push: 失败

    alt 重试队列未满
        MainQ->>RetryQ: 加入重试队列
        Note over RetryQ: retry_count=0, interval=base_interval
    else 重试队列已满
        MainQ->>Failed: 直接标记 push_failed
    end

    loop 重试循环
        Timer->>RetryQ: 定时器触发
        RetryQ->>RetryQ: 获取到期条目 (next_retry_time <= now)
        RetryQ->>Push: 重新推送
        Push->>Endpoint: 发送请求

        alt 推送成功
            Endpoint-->>Push: 成功
            Push->>RetryQ: 从队列移除
            Note over RetryQ: 标记成功，不进入 push_failed
        else 推送失败
            Endpoint-->>Push: 失败
            RetryQ->>RetryQ: retry_count++

            alt 重试次数 < max_retry_count
                RetryQ->>RetryQ: 计算下次重试时间<br/>interval = min(base*2^count, max)
            else 重试次数 >= max_retry_count
                RetryQ->>RetryQ: 从队列移除
                RetryQ->>Failed: 标记 push_failed
            end
        end
    end
```

### 4.2 状态追踪数据结构

#### 4.2.1 推送状态追踪

```cpp
// cos_zone_client.h - 推送状态追踪
struct cos_bilog_ts {
    uint64_t ts;                           // 时间戳
    uint64_t start_ts;                     // 启动时间戳
    std::set<string> not_fast_push;        // 未通过 fast_push 推送的 topic
    std::set<string> push_failed;          // fast_push 推送失败的 topic（重试耗尽后）
};
```

**字段说明**：
- `not_fast_push`：Topic 配置了 `fast_push=false`，或因其他原因未参与直接推送
- `push_failed`：尝试了 fast_push + 重试队列后仍然失败的 topic

#### 4.2.2 重试队列条目结构【新增】

```cpp
// cos_pubsub_retry_queue.h - 重试队列条目【新增】
struct retry_queue_entry {
    bfs_pubsub_entry entry;               // 原始事件条目
    std::string topic_name;                // Topic 名称
    int retry_count;                       // 当前重试次数
    utime_t next_retry_time;               // 下次重试时间
    uint64_t retry_interval_ms;            // 当前重试间隔（毫秒）
};

// 重试队列管理器【新增】
class PubSubRetryQueue {
    std::list<retry_queue_entry> entries;  // 重试条目列表
    CoroSharedMutex queue_lock;            // 队列锁
    size_t max_size;                       // 最大条目数限制
    int max_retry_count;                   // 最大重试次数
    uint64_t base_interval_ms;             // 基础重试间隔
    uint64_t max_interval_ms;              // 最大重试间隔
};
```

#### 4.2.3 指数退避算法

```cpp
// 计算下次重试间隔（指数退避）
uint64_t calculate_next_interval(int retry_count) {
    // interval = base_interval * 2^retry_count
    uint64_t interval = base_interval_ms << retry_count;
    // 不超过最大间隔
    return std::min(interval, max_interval_ms);
}

// 示例：base=100ms, max=5000ms
// retry 0: 100ms
// retry 1: 200ms
// retry 2: 400ms
// retry 3: 800ms
// retry 4: 1600ms
// retry 5: 3200ms
// retry 6+: 5000ms (max)
```

**Bilog 扫描时的判断逻辑**：
```cpp
// cos_pubsub_zone_client.cc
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

Fast Push 通过**三路径**保证可靠性：

| 场景 | 直接推送 | 重试队列 | Bilog 扫描 | 最终结果 |
| :--- | :--- | :--- | :--- | :--- |
| 直接推送成功 | ✅ | - | 跳过 | ✅ 成功 |
| 直接推送失败，重试成功 | ❌ | ✅ 指数退避重试 | 跳过 | ✅ 成功（延迟） |
| 直接推送失败，重试耗尽 | ❌ | ❌ 次数用尽 | ✅ 重试 | ✅ 成功（延迟更大） |
| 重试队列满 | ❌ | ❌ 直接标记失败 | ✅ 重试 | ✅ 成功（延迟更大） |
| 内存队列丢失 | - | - | ✅ 从 bilog 恢复 | ✅ 成功（延迟） |
| Topic fast_push=false | 跳过 | - | ✅ 推送 | ✅ 成功（延迟） |

**重试队列的优势**：
1. **不影响主队列**：失败事件独立处理，2. **更快恢复**：指数退避重试比等待 bilog 扫描更快
3. **可配置**：重试次数、间隔、队列大小均可配置

### 5.3 重试队列流程

```mermaid
sequenceDiagram
    participant Main as 主队列推送
    participant RetryQ as 重试队列
    participant Timer as 重试定时器
    participant Endpoint as 目标 Endpoint
    participant Bilog as Bilog 扫描

    Main->>Main: 推送事件
    Main->>Main: 推送失败

    alt 重试队列未满
        Main->>RetryQ: 加入重试队列
        Note over RetryQ: 记录 retry_count=0, next_retry_time
    else 重试队列已满
        Main->>Bilog: 直接标记 push_failed
    end

    loop 重试循环
        Timer->>RetryQ: 定时器触发
        RetryQ->>RetryQ: 获取到期条目
        RetryQ->>Endpoint: 推送事件

        alt 推送成功
            Endpoint-->>RetryQ: 成功
            RetryQ->>RetryQ: 从队列移除
            RetryQ->>RetryQ: 标记成功
        else 推送失败
            Endpoint-->>RetryQ: 失败
            RetryQ->>RetryQ: retry_count++

            alt 重试次数 < N
                RetryQ->>RetryQ: 计算下次重试时间<br/>指数退避
            else 重试次数 >= N
                RetryQ->>RetryQ: 从队列移除
                RetryQ->>Bilog: 标记 push_failed
            end
        end
    end
```

### 5.3 并发控制

- **队列分片**：多个队列 (`queues`) 并行处理，提高吞吐
- **协程锁**：`CoroSharedMutex` 保护队列访问
- **限流机制**：`tokens_waiter` 控制并发推送数量

---

## 6 可观测性与配置

### 6.1 配置项

#### 6.1.1 已有配置（代码已实现）

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `rgw_pubsub_push_period` | 1000 | 主队列定时器周期 (毫秒) |
| `rgw_pubsub_push_max_size` | 1000 | 主队列最大条目数 |
| `rgw_pubsub_push_queue_num` | - | 队列分片数量 |
| `rgw_sync_list_bilog_num` | 1000 | 单次扫描 bilog 数量 |
| `rgw_sync_max_run_num` | 10000 | 单轮处理最大事件数 |

#### 6.1.2 新增配置（待实现）【新增】

| 配置项 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `rgw_pubsub_retry_max_count` | 3 | 重试队列最大重试次数【新增】 |
| `rgw_pubsub_retry_queue_size` | 10000 | 重试队列最大条目数【新增】 |
| `rgw_pubsub_retry_base_interval` | 100 | 重试基础间隔 (毫秒)【新增】 |
| `rgw_pubsub_retry_max_interval` | 5000 | 重试最大间隔 (毫秒)【新增】 |
| `rgw_pubsub_retry_timer_period` | 100 | 重试队列定时器周期 (毫秒)【新增】 |

### 6.2 日志埋点

| 日志级别 | 位置 | 说明 |
| :--- | :--- | :--- |
| 0 | `process_bfs_queue_put_file` | 推送开始/结束 |
| 0 | `handle_pubsub_entry` | 接收 BFS 消息 |
| 10 | `fast_push 判断` | Topic 是否参与 fast_push |
| 20 | `pubsub_match` | 事件过滤详情 |

### 6.3 监控指标

> **指标系统说明**：
> MOS V8 中存在两套指标系统：
> 1. **Perf Counter 指标**：Ceph 内部性能计数器，通过 Ceph Manager Prometheus 模块导出，指标名称格式为 `ceph_rgw_pubsub_*`
> 2. **RGW Prometheus Exporter 指标**：RGW 自带的 Prometheus 端点（`/prometheus/metrics`），指标名称格式为 `sds_rgw_pubsub_*`
>
> **当前状态**：pubsub 相关指标只在 Perf Counter 中定义，RGW Prometheus Exporter 中**暂无** pubsub 指标【新增】

#### 6.3.1 已有 Perf Counter 指标（代码已实现）

| Perf Counter 名称 | Prometheus 导出名称 | 类型 | 说明 |
| :--- | :--- | :--- | :--- |
| `pubsub_push_ok` | `ceph_rgw_pubsub_push_ok` | Counter | 成功推送到 endpoint 的事件数 |
| `pubsub_push_failed` | `ceph_rgw_pubsub_push_failed` | Counter | 推送到 endpoint 失败的事件数 |
| `pubsub_push_pending` | `ceph_rgw_pubsub_push_pending` | Gauge | 等待 endpoint 响应的事件数 |
| `pubsub_store_ok` | `ceph_rgw_pubsub_store_ok` | Counter | 成功存储的 pubsub 事件数 |
| `pubsub_store_fail` | `ceph_rgw_pubsub_store_fail` | Counter | 存储失败的 pubsub 事件数 |
| `pubsub_events` | `ceph_rgw_pubsub_events` | Gauge | 存储中的 pubsub 事件数 |
| `pubsub_event_triggered` | `ceph_rgw_pubsub_event_triggered` | Counter | 触发的 pubsub 事件数（至少有一个 topic） |
| `pubsub_event_lost` | `ceph_rgw_pubsub_event_lost` | Counter | 丢失的 pubsub 事件数 |
| `pubsub_missing_conf` | `ceph_rgw_pubsub_missing_conf` | Counter | 因配置缺失无法处理的 pubsub 事件数 |

**代码位置**：[rgw_perf_counters.cc:85-88](src/rgw/rgw_perf_counters.cc#L85)

```cpp
// rgw_perf_counters.cc
plb.add_u64_counter(l_rgw_pubsub_push_ok, "pubsub_push_ok",
    "Pubsub events pushed to an endpoint");
plb.add_u64_counter(l_rgw_pubsub_push_failed, "pubsub_push_failed",
    "Pubsub events failed to be pushed to an endpoint");
plb.add_u64(l_rgw_pubsub_push_pending, "pubsub_push_pending",
    "Pubsub events pending reply from endpoint");
```

#### 6.3.2 新增 Perf Counter 指标（待实现）【新增】

| Perf Counter 名称 | Prometheus 导出名称 | 类型 | 说明 |
| :--- | :--- | :--- | :--- |
| `pubsub_fast_push_total` | `ceph_rgw_pubsub_fast_push_total` | Counter | fast_push 直接推送的事件总数 |
| `pubsub_fast_push_success` | `ceph_rgw_pubsub_fast_push_success` | Counter | fast_push 直接推送成功的事件数 |
| `pubsub_fast_push_failed` | `ceph_rgw_pubsub_fast_push_failed` | Counter | fast_push 直接推送失败的事件数 |
| `pubsub_bilog_push_total` | `ceph_rgw_pubsub_bilog_push_total` | Counter | bilog 扫描路径推送的事件总数 |
| `pubsub_queue_size` | `ceph_rgw_pubsub_queue_size` | Gauge | 主队列当前大小 |
| `pubsub_retry_queue_size` | `ceph_rgw_pubsub_retry_queue_size` | Gauge | 重试队列当前大小 |
| `pubsub_retry_total` | `ceph_rgw_pubsub_retry_total` | Counter | 重试队列推送总数 |
| `pubsub_retry_success` | `ceph_rgw_pubsub_retry_success` | Counter | 重试队列推送成功数 |
| `pubsub_retry_failed` | `ceph_rgw_pubsub_retry_failed` | Counter | 重试队列推送失败数 |
| `pubsub_retry_exhausted` | `ceph_rgw_pubsub_retry_exhausted` | Counter | 重试次数耗尽的事件数 |
| `pubsub_latency` | `ceph_rgw_pubsub_latency` | Histogram | 推送延迟 |

**新增 Perf Counter 定义**：

```cpp
// rgw_perf_counters.h - 新增指标枚举【新增】
l_rgw_pubsub_fast_push_total,
l_rgw_pubsub_fast_push_success,
l_rgw_pubsub_fast_push_failed,
l_rgw_pubsub_bilog_push_total,
l_rgw_pubsub_queue_size,
l_rgw_pubsub_retry_queue_size,
l_rgw_pubsub_retry_total,
l_rgw_pubsub_retry_success,
l_rgw_pubsub_retry_failed,
l_rgw_pubsub_retry_exhausted,
l_rgw_pubsub_latency,

// rgw_perf_counters.cc - 新增指标注册【新增】
plb.add_u64_counter(l_rgw_pubsub_fast_push_total, "pubsub_fast_push_total",
    "Pubsub events pushed via fast_push path");
plb.add_u64_counter(l_rgw_pubsub_fast_push_success, "pubsub_fast_push_success",
    "Pubsub events successfully pushed via fast_push");
plb.add_u64_counter(l_rgw_pubsub_fast_push_failed, "pubsub_fast_push_failed",
    "Pubsub events failed to push via fast_push");
plb.add_u64_counter(l_rgw_pubsub_bilog_push_total, "pubsub_bilog_push_total",
    "Pubsub events pushed via bilog scan path");
plb.add_u64(l_rgw_pubsub_queue_size, "pubsub_queue_size",
    "Current size of main pubsub queue");
plb.add_u64(l_rgw_pubsub_retry_queue_size, "pubsub_retry_queue_size",
    "Current size of retry queue");
plb.add_u64_counter(l_rgw_pubsub_retry_total, "pubsub_retry_total",
    "Total retry attempts");
plb.add_u64_counter(l_rgw_pubsub_retry_success, "pubsub_retry_success",
    "Successful retry pushes");
plb.add_u64_counter(l_rgw_pubsub_retry_failed, "pubsub_retry_failed",
    "Failed retry pushes");
plb.add_u64_counter(l_rgw_pubsub_retry_exhausted, "pubsub_retry_exhausted",
    "Events exhausted all retries");
plb.add_time(l_rgw_pubsub_latency, "pubsub_latency",
    "Pubsub push latency");
```

#### 6.3.3 新增 RGW Prometheus Exporter 指标（待实现）【新增】

> **说明**：以下指标需要在 `rgw_prometheus_exporter.cc` 中新增，通过 RGW 的 `/prometheus/metrics` 端点暴露。
> 指标名称遵循 `sds_rgw_pubsub_*` 格式，与现有 `sds_rgw_*` 指标保持一致。
>
> 注：这些指标默认关闭，按需打开

| Prometheus 指标名称 | 类型 | 说明 |
| :--- | :--- | :--- |
| `sds_rgw_pubsub_push_total` | Counter | 推送事件总数（按 topic 分组） |
| `sds_rgw_pubsub_push_success` | Counter | 推送成功数（按 topic 分组） |
| `sds_rgw_pubsub_push_failed` | Counter | 推送失败数（按 topic 分组） |
| `sds_rgw_pubsub_fast_push_total` | Counter | fast_push 路径推送总数 |
| `sds_rgw_pubsub_bilog_push_total` | Counter | bilog 扫描路径推送总数 |
| `sds_rgw_pubsub_queue_size` | Gauge | 主队列当前大小 |
| `sds_rgw_pubsub_retry_queue_size` | Gauge | 重试队列当前大小 |
| `sds_rgw_pubsub_retry_total` | Counter | 重试总数 |
| `sds_rgw_pubsub_retry_exhausted` | Counter | 重试耗尽事件数 |
| `sds_rgw_pubsub_latency` | Histogram | 推送延迟直方图 |

**新增 Prometheus Exporter 代码**：

```cpp
// rgw_prometheus_exporter.cc - 新增指标注册【新增】
// 在 register_common_metrics() 或新增 register_pubsub_metrics() 中添加

// 带标签的指标（按 topic 分组）
Labels pubsub_labels = {{"rgw_id", rgw_id}, {"topic", ""}};

registry->add_family<CounterEnhanced>("sds_rgw_pubsub_push_total",
    "Total pubsub push attempts", {{"rgw_id", rgw_id}});
registry->add_family<CounterEnhanced>("sds_rgw_pubsub_push_success",
    "Successful pubsub pushes", {{"rgw_id", rgw_id}});
registry->add_family<CounterEnhanced>("sds_rgw_pubsub_push_failed",
    "Failed pubsub pushes", {{"rgw_id", rgw_id}});
registry->add_family<CounterEnhanced>("sds_rgw_pubsub_fast_push_total",
    "Pubsub events pushed via fast_push", {{"rgw_id", rgw_id}});
registry->add_family<CounterEnhanced>("sds_rgw_pubsub_bilog_push_total",
    "Pubsub events pushed via bilog scan", {{"rgw_id", rgw_id}});
registry->add_family<GaugeEnhanced>("sds_rgw_pubsub_queue_size",
    "Current size of main pubsub queue", {{"rgw_id", rgw_id}});
registry->add_family<GaugeEnhanced>("sds_rgw_pubsub_retry_queue_size",
    "Current size of retry queue", {{"rgw_id", rgw_id}});
registry->add_family<CounterEnhanced>("sds_rgw_pubsub_retry_total",
    "Total retry attempts", {{"rgw_id", rgw_id}});
registry->add_family<CounterEnhanced>("sds_rgw_pubsub_retry_exhausted",
    "Events exhausted all retries", {{"rgw_id", rgw_id}});
registry->add_family<HistogramEnhanced>("sds_rgw_pubsub_latency",
    "Pubsub push latency", {{"rgw_id", rgw_id}});

// 新增接口方法【新增】
void RGWPrometheusExporter::add_pubsub_push(const std::string& topic,
                                            const std::string& path,  // "fast_push" or "bilog"
                                            const std::string& status, // "success" or "failed"
                                            uint64_t latency_ms) {
  Labels labels = {{"rgw_id", rgw_id}, {"topic", topic}, {"path", path}};
  registry->inc<CounterEnhanced>(1, "sds_rgw_pubsub_push_total", labels);

  if (status == "success") {
    registry->inc<CounterEnhanced>(1, "sds_rgw_pubsub_push_success", labels);
  } else {
    registry->inc<CounterEnhanced>(1, "sds_rgw_pubsub_push_failed", labels);
  }

  if (path == "fast_push") {
    registry->inc<CounterEnhanced>(1, "sds_rgw_pubsub_fast_push_total", {{"rgw_id", rgw_id}});
  } else {
    registry->inc<CounterEnhanced>(1, "sds_rgw_pubsub_bilog_push_total", {{"rgw_id", rgw_id}});
  }

  registry->observe<HistogramEnhanced>(latency_ms, "sds_rgw_pubsub_latency", labels);
}

void RGWPrometheusExporter::update_pubsub_queue_size(uint64_t main_size, uint64_t retry_size) {
  registry->set<GaugeEnhanced>(main_size, "sds_rgw_pubsub_queue_size", {{"rgw_id", rgw_id}});
  registry->set<GaugeEnhanced>(retry_size, "sds_rgw_pubsub_retry_queue_size", {{"rgw_id", rgw_id}});
}

void RGWPrometheusExporter::add_pubsub_retry(const std::string& status) {
  registry->inc<CounterEnhanced>(1, "sds_rgw_pubsub_retry_total", {{"rgw_id", rgw_id}});
  if (status == "exhausted") {
    registry->inc<CounterEnhanced>(1, "sds_rgw_pubsub_retry_exhausted", {{"rgw_id", rgw_id}});
  }
}
```

#### 6.3.4 指标埋点位置

| 指标 | 埋点位置 | 代码文件 |
| :--- | :--- | :--- |
| `pubsub_push_ok` | 推送成功后 | cos_pubsub_zone_client.cc:1110 |
| `pubsub_push_failed` | 推送失败后 | cos_pubsub_zone_client.cc:1079 |
| `pubsub_push_pending` | 推送前 inc，推送后 dec | cos_pubsub_zone_client.cc:1069-1075 |
| `pubsub_fast_push_*` | process_bfs_queue_put_file 中 | 【新增】 |
| `pubsub_bilog_push_*` | inc_sync_bfs_pubsub 中 | 【新增】 |
| `pubsub_queue_size` | 队列大小变化时 | 【新增】 |
| `pubsub_retry_*` | 重试队列操作时 | 【新增】 |

#### 6.3.5 Prometheus 查询示例

> **指标来源说明**：
> - 以下查询基于 **Ceph Manager Prometheus 模块**导出的 Perf Counter 指标，前缀为 `ceph_rgw_`
> - 如果实现了 RGW Prometheus Exporter 指标（`sds_rgw_pubsub_*`），可通过 RGW 的 `/prometheus/metrics` 端点查询
> - 两套指标可同时使用，互为补充

##### 基础监控查询

```promql
# ============================================
# 推送成功率（核心指标）
# ============================================
# 整体推送成功率
sum(rate(ceph_rgw_pubsub_push_ok[5m])) /
(sum(rate(ceph_rgw_pubsub_push_ok[5m])) + sum(rate(ceph_rgw_pubsub_push_failed[5m]))) * 100

# 按 RGW 实例分组的推送成功率
sum by (instance) (rate(ceph_rgw_pubsub_push_ok[5m])) /
(sum by (instance) (rate(ceph_rgw_pubsub_push_ok[5m])) + sum by (instance) (rate(ceph_rgw_pubsub_push_failed[5m]))) * 100

# ============================================
# 推送吞吐量（QPS）
# ============================================
# 每秒推送成功数
sum(rate(ceph_rgw_pubsub_push_ok[5m]))

# 每秒推送失败数
sum(rate(ceph_rgw_pubsub_push_failed[5m]))

# 总推送请求数（成功 + 失败）
sum(rate(ceph_rgw_pubsub_push_ok[5m])) + sum(rate(ceph_rgw_pubsub_push_failed[5m]))

# ============================================
# 推送延迟
# ============================================
# 平均推送延迟（秒）
rate(ceph_rgw_pubsub_latency_sum[5m]) / rate(ceph_rgw_pubsub_latency_count[5m])

# P99 推送延迟
histogram_quantile(0.99, rate(ceph_rgw_pubsub_latency_bucket[5m]))

# P95 推送延迟
histogram_quantile(0.95, rate(ceph_rgw_pubsub_latency_bucket[5m]))

# ============================================
# 队列积压
# ============================================
# 待推送事件数（等待 endpoint 响应）
sum(ceph_rgw_pubsub_push_pending)

# 主队列当前大小
sum(ceph_rgw_pubsub_queue_size)

# 重试队列当前大小
sum(ceph_rgw_pubsub_retry_queue_size)

# 总积压事件数
sum(ceph_rgw_pubsub_push_pending) + sum(ceph_rgw_pubsub_queue_size) + sum(ceph_rgw_pubsub_retry_queue_size)
```

##### Fast Push 路径监控

```promql
# ============================================
# Fast Push 路径指标
# ============================================
# Fast Push 推送总数
sum(rate(ceph_rgw_pubsub_fast_push_total[5m]))

# Fast Push 成功数
sum(rate(ceph_rgw_pubsub_fast_push_success[5m]))

# Fast Push 失败数
sum(rate(ceph_rgw_pubsub_fast_push_failed[5m]))

# Fast Push 成功率
sum(rate(ceph_rgw_pubsub_fast_push_success[5m])) /
sum(rate(ceph_rgw_pubsub_fast_push_total[5m])) * 100

# Fast Push 首次推送失败后进入重试的比例
sum(rate(ceph_rgw_pubsub_fast_push_failed[5m])) /
sum(rate(ceph_rgw_pubsub_fast_push_total[5m])) * 100
```

##### Bilog 扫描路径监控

```promql
# ============================================
# Bilog 扫描路径指标
# ============================================
# Bilog 扫描推送总数
sum(rate(ceph_rgw_pubsub_bilog_push_total[5m]))

# Fast Push vs Bilog 推送比例
sum(rate(ceph_rgw_pubsub_fast_push_total[5m])) /
sum(rate(ceph_rgw_pubsub_bilog_push_total[5m]))

# Fast Push 路径占比
sum(rate(ceph_rgw_pubsub_fast_push_total[5m])) /
(sum(rate(ceph_rgw_pubsub_fast_push_total[5m])) + sum(rate(ceph_rgw_pubsub_bilog_push_total[5m]))) * 100
```

##### 重试队列监控

```promql
# ============================================
# 重试队列状态
# ============================================
# 重试队列当前积压数
sum(ceph_rgw_pubsub_retry_queue_size)

# 重试队列利用率（当前大小 / 最大容量）
sum(ceph_rgw_pubsub_retry_queue_size) / 10000 * 100

# ============================================
# 重试推送指标
# ============================================
# 重试推送总数
sum(rate(ceph_rgw_pubsub_retry_total[5m]))

# 重试成功数
sum(rate(ceph_rgw_pubsub_retry_success[5m]))

# 重试失败数
sum(rate(ceph_rgw_pubsub_retry_failed[5m]))

# 重试耗尽数（最终进入 push_failed）
sum(rate(ceph_rgw_pubsub_retry_exhausted[5m]))

# 重试成功率
sum(rate(ceph_rgw_pubsub_retry_success[5m])) /
sum(rate(ceph_rgw_pubsub_retry_total[5m])) * 100

# 每分钟重试耗尽数（告警关键指标）
sum(increase(ceph_rgw_pubsub_retry_exhausted[1m]))
```

##### 事件触发与存储监控

```promql
# ============================================
# 事件触发监控
# ============================================
# 每秒触发的事件数（至少有一个 topic）
sum(rate(ceph_rgw_pubsub_event_triggered[5m]))

# 每秒丢失的事件数
sum(rate(ceph_rgw_pubsub_event_lost[5m]))

# 配置缺失导致无法处理的事件数
sum(rate(ceph_rgw_pubsub_missing_conf[5m]))

# 事件丢失率
sum(rate(ceph_rgw_pubsub_event_lost[5m])) /
sum(rate(ceph_rgw_pubsub_event_triggered[5m])) * 100

# ============================================
# 存储监控
# ============================================
# 成功存储的 pubsub 事件数
sum(rate(ceph_rgw_pubsub_store_ok[5m]))

# 存储失败的 pubsub 事件数
sum(rate(ceph_rgw_pubsub_store_fail[5m]))

# 当前存储中的 pubsub 事件数
sum(ceph_rgw_pubsub_events)

# 存储成功率
sum(rate(ceph_rgw_pubsub_store_ok[5m])) /
(sum(rate(ceph_rgw_pubsub_store_ok[5m])) + sum(rate(ceph_rgw_pubsub_store_fail[5m]))) * 100
```

##### RGW Prometheus Exporter 指标查询（待实现）【新增】

> 以下查询基于 RGW Prometheus Exporter 指标（`sds_rgw_pubsub_*`），需要在 `rgw_prometheus_exporter.cc` 中实现后可用。

```promql
# ============================================
# 按 Topic 分组的推送统计
# ============================================
# 各 Topic 推送总数
sum by (topic) (rate(sds_rgw_pubsub_push_total[5m]))

# 各 Topic 推送成功数
sum by (topic) (rate(sds_rgw_pubsub_push_success[5m]))

# 各 Topic 推送失败数
sum by (topic) (rate(sds_rgw_pubsub_push_failed[5m]))

# 各 Topic 推送成功率
sum by (topic) (rate(sds_rgw_pubsub_push_success[5m])) /
sum by (topic) (rate(sds_rgw_pubsub_push_total[5m])) * 100

# ============================================
# 按路径分组的推送延迟
# ============================================
# fast_push 路径平均延迟
rate(sds_rgw_pubsub_latency_sum{path="fast_push"}[5m]) /
rate(sds_rgw_pubsub_latency_count{path="fast_push"}[5m])

# bilog 路径平均延迟
rate(sds_rgw_pubsub_latency_sum{path="bilog"}[5m]) /
rate(sds_rgw_pubsub_latency_count{path="bilog"}[5m])

# fast_push 路径 P99 延迟
histogram_quantile(0.99, sum by (le) (rate(sds_rgw_pubsub_latency_bucket{path="fast_push"}[5m])))

# ============================================
# RGW 实例级别的队列监控
# ============================================
# 各 RGW 实例的主队列大小
sds_rgw_pubsub_queue_size

# 各 RGW 实例的重试队列大小
sds_rgw_pubsub_retry_queue_size

# 各 RGW 实例的重试耗尽数
sum by (rgw_id) (increase(sds_rgw_pubsub_retry_exhausted[5m]))
```

##### 告警规则示例

```yaml
# ============================================
# Prometheus 告警规则配置
# ============================================
groups:
  - name: pubsub_alerts
    rules:
      # 推送成功率低于 99%
      - alert: PubSubPushSuccessRateLow
        expr: |
          sum(rate(ceph_rgw_pubsub_push_ok[5m])) /
          (sum(rate(ceph_rgw_pubsub_push_ok[5m])) + sum(rate(ceph_rgw_pubsub_push_failed[5m]))) * 100 < 99
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "PubSub 推送成功率低于 99%"
          description: "当前推送成功率为 {{ $value | printf \"%.2f\" }}%"

      # 推送成功率低于 95%
      - alert: PubSubPushSuccessRateCritical
        expr: |
          sum(rate(ceph_rgw_pubsub_push_ok[5m])) /
          (sum(rate(ceph_rgw_pubsub_push_ok[5m])) + sum(rate(ceph_rgw_pubsub_push_failed[5m]))) * 100 < 95
        for: 3m
        labels:
          severity: critical
        annotations:
          summary: "PubSub 推送成功率低于 95%"
          description: "当前推送成功率为 {{ $value | printf \"%.2f\" }}%，请立即检查"

      # 重试队列积压超过 80%
      - alert: PubSubRetryQueueBacklog
        expr: sum(ceph_rgw_pubsub_retry_queue_size) / 10000 * 100 > 80
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "PubSub 重试队列积压超过 80%"
          description: "重试队列当前大小为 {{ $value | printf \"%.0f\" }}%"

      # 重试队列已满
      - alert: PubSubRetryQueueFull
        expr: sum(ceph_rgw_pubsub_retry_queue_size) >= 10000
        for: 1m
        labels:
          severity: critical
        annotations:
          summary: "PubSub 重试队列已满"
          description: "新失败事件将直接标记为 push_failed"

      # 重试耗尽数激增
      - alert: PubSubRetryExhaustedSpike
        expr: sum(increase(ceph_rgw_pubsub_retry_exhausted[5m])) > 100
        for: 2m
        labels:
          severity: warning
        annotations:
          summary: "PubSub 重试耗尽事件激增"
          description: "过去 5 分钟有 {{ $value }} 个事件重试耗尽"

      # P99 延迟超过 5 秒
      - alert: PubSubHighLatency
        expr: histogram_quantile(0.99, rate(ceph_rgw_pubsub_latency_bucket[5m])) > 5
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "PubSub P99 推送延迟过高"
          description: "P99 延迟为 {{ $value | humanizeDuration }}"

      # 事件丢失
      - alert: PubSubEventLost
        expr: sum(rate(ceph_rgw_pubsub_event_lost[5m])) > 0
        for: 1m
        labels:
          severity: critical
        annotations:
          summary: "PubSub 事件丢失"
          description: "检测到事件丢失，速率为 {{ $value }}/s"

      # Fast Push 失败率过高
      - alert: PubSubFastPushFailureHigh
        expr: |
          sum(rate(ceph_rgw_pubsub_fast_push_failed[5m])) /
          sum(rate(ceph_rgw_pubsub_fast_push_total[5m])) * 100 > 10
        for: 5m
        labels:
          severity: warning
        annotations:
          summary: "Fast Push 首次推送失败率超过 10%"
          description: "当前失败率为 {{ $value | printf \"%.2f\" }}%"
```

##### Grafana Dashboard 面板建议

```yaml
# ============================================
# Grafana Dashboard 面板配置建议
# ============================================
dashboard:
  title: "RGW PubSub Fast Push 监控"

  panels:
    # 第一行：核心指标概览
    - title: "推送成功率"
      type: stat
      targets:
        - expr: |
            sum(rate(ceph_rgw_pubsub_push_ok[5m])) /
            (sum(rate(ceph_rgw_pubsub_push_ok[5m])) + sum(rate(ceph_rgw_pubsub_push_failed[5m]))) * 100
      thresholds:
        - value: 0, color: red
        - value: 95, color: yellow
        - value: 99, color: green

    - title: "推送 QPS"
      type: graph
      targets:
        - expr: sum(rate(ceph_rgw_pubsub_push_ok[5m]))
          legendFormat: "成功/s"
        - expr: sum(rate(ceph_rgw_pubsub_push_failed[5m]))
          legendFormat: "失败/s"

    - title: "推送延迟 (P99)"
      type: stat
      targets:
        - expr: histogram_quantile(0.99, rate(ceph_rgw_pubsub_latency_bucket[5m]))
      unit: s

    # 第二行：队列状态
    - title: "队列积压"
      type: graph
      targets:
        - expr: sum(ceph_rgw_pubsub_push_pending)
          legendFormat: "待响应"
        - expr: sum(ceph_rgw_pubsub_queue_size)
          legendFormat: "主队列"
        - expr: sum(ceph_rgw_pubsub_retry_queue_size)
          legendFormat: "重试队列"

    # 第三行：路径分布
    - title: "Fast Push vs Bilog 分布"
      type: piechart
      targets:
        - expr: sum(rate(ceph_rgw_pubsub_fast_push_total[5m]))
          legendFormat: "Fast Push"
        - expr: sum(rate(ceph_rgw_pubsub_bilog_push_total[5m]))
          legendFormat: "Bilog 扫描"

    # 第四行：重试队列详情
    - title: "重试队列状态"
      type: graph
      targets:
        - expr: sum(rate(ceph_rgw_pubsub_retry_total[5m]))
          legendFormat: "重试总数/s"
        - expr: sum(rate(ceph_rgw_pubsub_retry_success[5m]))
          legendFormat: "重试成功/s"
        - expr: sum(rate(ceph_rgw_pubsub_retry_exhausted[5m]))
          legendFormat: "重试耗尽/s"
```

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

| 序号 | 检查项目                                 | 说明                                                       | 自检结果 |
| :-- | :--- | :--- | :--- |
| 1    | 所有的规格限制是否已经整理完毕？         | 特性的规格限制必须提前梳理清楚                             | 完成     |
| 2    | 设计文档中，是否包含特性使用的场景       | 新增必须明确特性的使用场景                                 | 完成     |
| 3    | 是否考虑了接口并发的影响？               | 能无锁就无锁。多线程访问的数据结构需小心处理               | 完成     |
| 4    | 是否依赖了时间戳？时间跳变会不会受影响？ | 强依赖时间的，要使用ceph_monotonic_now                     | NA       |
| 5    | 模块间交互接口是否有变更                 | 例如OM调用底层创建故障域的pyx接口等                        | NA       |
| 6    | 对外API是否有变更                        | 包括但不限于rbd命令行，rest api等                          | NA       |
| 7    | 遇到时间不可控的操作，注意心跳超时       | 这里要考虑线程超时处理                                     | 完成     |
| 8    | 是否考虑了改动流程对其他流程的影响？     | 改动点，如果被多个流程依赖。需要全面考虑                   | 完成     |
| 9    | 是否会受cephx影响？                      | cephx开关开启后，是否会导致功能不可用                      | NA       |
| 10   | 安全相关排查                             | 是否新增明文密码打印，或引入可能存在安全红线的第三方组件等 | NA       |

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
