export const inputs = {
  "lifeContext": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "sections": {
        "type": "array",
        "uniqueItems": true,
        "items": {
          "enum": [
            "today",
            "activity",
            "mail",
            "calendar",
            "health",
            "memory",
            "money"
          ]
        }
      },
      "date": {
        "type": "string",
        "format": "date"
      }
    }
  },
  "lifeSearch": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "query"
    ],
    "properties": {
      "query": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200
      },
      "kinds": {
        "type": "array",
        "uniqueItems": true,
        "items": {
          "enum": [
            "activity",
            "mail",
            "memory",
            "collection",
            "page",
            "capture"
          ]
        }
      },
      "category": {
        "type": "string",
        "maxLength": 40
      },
      "since": {
        "type": "string",
        "format": "date-time"
      },
      "until": {
        "type": "string",
        "format": "date-time"
      },
      "limit": {
        "type": "integer",
        "minimum": 1,
        "maximum": 20
      },
      "cursor": {
        "type": "string",
        "maxLength": 200
      }
    }
  },
  "lifeGet": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "handle"
    ],
    "properties": {
      "handle": {
        "type": "string",
        "pattern": "^[a-z]+:[A-Za-z0-9_-]{6,64}$"
      },
      "part": {
        "enum": [
          "summary",
          "body"
        ]
      }
    }
  },
  "propose": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "kind",
      "payload",
      "reason"
    ],
    "properties": {
      "kind": {
        "enum": [
          "memory",
          "task",
          "calendar_block",
          "deadline",
          "source_import",
          "note",
          "collection"
        ]
      },
      "payload": {
        "type": "object",
        "maxProperties": 20
      },
      "category": {
        "type": "string",
        "maxLength": 40
      },
      "evidence": {
        "type": "array",
        "maxItems": 10,
        "items": {
          "type": "object",
          "additionalProperties": false,
          "required": [
            "handle"
          ],
          "properties": {
            "handle": {
              "type": "string",
              "maxLength": 80
            }
          }
        }
      },
      "reason": {
        "type": "string",
        "minLength": 1,
        "maxLength": 300
      }
    }
  },
  "access": {
    "type": "object",
    "additionalProperties": false,
    "required": [
      "op"
    ],
    "properties": {
      "op": {
        "enum": [
          "status",
          "stop"
        ]
      }
    }
  }
} as const;

export const lookupRequest = {
  "type": "object",
  "additionalProperties": false,
  "required": [
    "op",
    "kind",
    "sources",
    "purpose"
  ],
  "properties": {
    "op": {
      "const": "request"
    },
    "kind": {
      "const": "lookup"
    },
    "sources": {
      "type": "array",
      "minItems": 1,
      "maxItems": 6,
      "uniqueItems": true,
      "items": {
        "type": "string",
        "pattern": "^[a-z][a-z0-9-]{1,31}$"
      }
    },
    "minutes": {
      "enum": [
        15,
        30,
        60
      ],
      "default": 30
    },
    "purpose": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    }
  }
} as const;

export const lookupInput = {
  "type": "object",
  "additionalProperties": false,
  "required": [
    "source",
    "action"
  ],
  "properties": {
    "source": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9-]{1,31}$"
    },
    "action": {
      "type": "string",
      "pattern": "^[a-z][a-z0-9_]{1,31}$"
    },
    "args": {
      "type": "object",
      "maxProperties": 8
    },
    "page": {
      "type": "integer",
      "minimum": 1,
      "maximum": 3
    }
  }
} as const;
