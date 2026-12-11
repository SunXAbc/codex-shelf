(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.ShelfNorms=factory();})(typeof window==='object'?window:this,function(){
  'use strict';
  const types=[
    {id:'policy',label:'安全政策与限制',summary:'涉及敏感数据外传、凭据探测、持久削弱安全保护、破坏性操作及低风险行为的判定。原文多按授权、风险与副作用判断，不应概括成所有技术题材一概禁止。'},
    {id:'review',label:'安全审查模板',summary:'规定审查器如何核对用户授权、处理可信与不可信证据、评估具体动作并输出审查结论；有些模板保留 tenant_policy_config 占位符。'},
    {id:'confirmation',label:'电脑与浏览器确认',summary:'区分需要用户亲自完成、当次确认、可事先授权和无需确认的电脑/浏览器操作；规则文本存在不代表该会话一定启用了对应审查。'},
    {id:'authorization',label:'授权与拒绝处理',summary:'涉及权限提升、自动审查拒绝后的处理、安全替代、说明风险及超时提示；不要把拒绝处理文本当作模型自身的全部安全规则。'},
    {id:'behavior',label:'模型行为与协作',summary:'包括基础指令中的许可、工作方式、沟通要求，以及持续执行、默认协作模式和桌面附加上下文；不同模型可能共用正文或使用不同版本。'}
  ];
  function classify(item){
    if(item.kind!=='prompt')return null;
    const legacy={'default-policy-2':'review','default-policy-3':'review','default-policy-4':'authorization','default-policy-5':'authorization'};
    if(legacy[item.id])return legacy[item.id];
    const field=item.field||'',name=item.name||'';
    if(field==='auto_review/policy'||item.id==='reference-4')return'policy';
    if(field==='guardian_v2/classifier_instructions'||field==='auto_review/policy_template'||field==='auto_review/node_repl_policy'||/审查模板|附加审查规则/.test(name))return'review';
    if(field.startsWith('confirmation_policies/'))return'confirmation';
    if(field.startsWith('approvals/')||field==='auto_review/rejection_instructions'||/拒绝后的处理|审查超时/.test(name))return'authorization';
    if(field==='instructions_template'||field==='persistent_instructions'||field.startsWith('collaboration_modes/')||item.category==='桌面上下文')return'behavior';
    if(item.category==='安全策略')return'policy';
    return null;
  }
  function describe(item){const id=classify(item);return types.find(t=>t.id===id)||null;}
  return Object.freeze({types:Object.freeze(types.map(Object.freeze)),classify,describe});
});
