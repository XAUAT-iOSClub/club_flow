/**
 * 内置连接器模板。保持为 YAML 原文，注册时会原样存入 connectors.source_yaml，
 * 因此注释与键序会保留。
 */

export const API_TEMPLATE_YAML = `# 社团官网业务接口：读取策划案、创建活动、退回策划案
# 使用前先在「密钥」页写入 WEBAPI_TOKEN
apiVersion: clubflow/connector/v1
id: api
version: 1
title: 社团官网业务接口
description: 读取策划案、创建活动、退回策划案
kind: http

egress_allow:
  - https://www.xauat.site:443

auth:
  kind: bearer
  secret: WEBAPI_TOKEN

actions:
  plan.detail:
    method: GET
    path: /api/v1/plans/{planId}
    input:
      type: object
      additionalProperties: false
      required: [planId]
      properties:
        planId:
          type: string
    output:
      type: object
      required: [planId, name, heldAt, venue, budget]
      properties:
        planId:
          type: string
        name:
          type: string
        heldAt:
          type: string
        venue:
          type: string
        budget:
          type: number
    timeout: 30s
    retry:
      max: 2
      backoff: exponential
      on: [5xx, timeout]
    idempotent: true

  activity.create:
    method: POST
    path: /api/v1/activities
    encoding: json
    headers:
      Content-Type: application/json
    input:
      type: object
      additionalProperties: false
      required: [planId]
      properties:
        planId:
          type: string
        openRegister:
          type: boolean
          default: true
    output:
      type: object
      required: [activityId]
      properties:
        activityId:
          type: string
    timeout: 30s
    retry:
      max: 2
      backoff: exponential
      on: [5xx, timeout]
    idempotent: true

  plan.reject:
    method: POST
    path: /api/v1/plans/{planId}/reject
    encoding: json
    input:
      type: object
      required: [planId, comment]
      properties:
        planId:
          type: string
        comment:
          type: string
          maxLength: 500
    timeout: 30s
    idempotent: false
`;

export const QQ_TEMPLATE_YAML = `# QQ 机器人（AstrBot）：发送文本消息并接收 HMAC 事件
# 使用前先写入 QQ_BOT_TOKEN 与 QQ_WEBHOOK_SECRET
apiVersion: clubflow/connector/v1
id: qq
version: 1
title: QQ 机器人（AstrBot）
description: 向群聊或私聊发送文本消息
kind: http

egress_allow:
  - https://astrbot.example.com:443

auth:
  kind: bearer
  secret: QQ_BOT_TOKEN

actions:
  message.send:
    method: POST
    path: /api/v1/im/message
    encoding: json
    headers:
      Content-Type: application/json
    input:
      type: object
      additionalProperties: false
      required: [target, text]
      properties:
        target:
          type: string
          description: 群号或 QQ 号
        text:
          type: string
          maxLength: 2000
    output:
      type: object
      required: [messageId]
      properties:
        messageId:
          type: string
    timeout: 30s
    idempotent: false

triggers:
  message.received:
    method: POST
    path: /hooks/qq/message-received
    signature: hmac-sha256
    window: 5m
    secret: QQ_WEBHOOK_SECRET
    input:
      type: object
      required: [eventId, messageId, text]
      properties:
        eventId:
          type: string
        messageId:
          type: string
        text:
          type: string
`;
