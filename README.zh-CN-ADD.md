# Rewards Dashboard 简体中文版 - ADD

在 [Foch0x97/rewards-dashboard-zh-cn](https://github.com/Foch0x97/rewards-dashboard-zh-cn.git) 的基础上进行微调，目前仅支持：

1. 自动创建ghcr的Docker Images
    - Images的版本标签依据[mgrimace/rewards-dashboard](https://github.com/mgrimace/rewards-dashboard)仓库合并时的发布版本，例如发布版本为v2.1.2，则创建的Images的版本标签为v2.1.2.x。
2. 增加了标准Webhook的通知渠道
