/* Carpetas de anexos por trámite. Los permisos y los enlaces de los archivos se conservan. */
function carpetaTramite_(t) {
  var root=DriveApp.getFolderById(prop_('DRIVE_FOLDER_ID',true)), key='TRAMITE_FOLDER_'+t.id;
  var id=prop_(key), folder=null, name=String(t.nombre).replace(/[\u0000-\u001f]/g,' ').slice(0,150)+' ['+t.id+']';
  if(id){try{folder=DriveApp.getFolderById(id);if(folder.isTrashed())folder=null;else{var parents=folder.getParents(),valid=false;while(parents.hasNext())if(parents.next().getId()===root.getId())valid=true;if(!valid)folder=null;}}catch(e){folder=null;}}
  if(!folder){var existing=root.getFoldersByName(name);folder=existing.hasNext()?existing.next():root.createFolder(name);props_().setProperty(key,folder.getId());}
  if(folder.getName()!==name)folder.setName(name);
  return folder;
}
function ubicarAnexoTramite_(r) {
  var t=findTramite_(r.tramite_id), folder=carpetaTramite_(t);
  var a=readAll_('PE_Anexos').filter(function(x){return x.id===r.anexo_id;})[0];
  if(!a||!a.drive_file_id)return;
  var refs=readAll_('PE_AnexoRelaciones').filter(function(x){return x.anexo_id===r.anexo_id&&x.tramite_id!==r.tramite_id;});
  var file=DriveApp.getFileById(a.drive_file_id);
  if(!refs.length){file.moveTo(folder);return;}
  var owner=readAll_('PE_AnexoRelaciones').filter(function(x){return x.anexo_id===r.anexo_id;})[0];
  if(owner.tramite_id===r.tramite_id){file.moveTo(folder);return;}
  var sk='TRAMITE_SHORTCUT_'+r.tramite_id+'_'+r.anexo_id;
  if(!prop_(sk)){var shortcut=DriveApp.createShortcut(file.getId());shortcut.moveTo(folder);props_().setProperty(sk,shortcut.getId());}
}
var appendRowSinCarpetas_=appendRow_;
appendRow_=function(name,obj){
 if(name==='PE_Tramites')carpetaTramite_(obj);
 if(name==='PE_AnexoRelaciones')ubicarAnexoTramite_(obj);
 return appendRowSinCarpetas_(name,obj);
};
var updateRowSinCarpetas_=updateRow_;
updateRow_=function(name,row,obj){
 if(name==='PE_Tramites')carpetaTramite_(obj);
 return updateRowSinCarpetas_(name,row,obj);
};
function organizarCarpetasAnexos() {
 var lock=LockService.getScriptLock();lock.waitLock(30000);
 try{
  var all=readAll_('PE_Tramites'), pendientes=all.filter(function(t){return !prop_('TRAMITE_FOLDER_'+t.id);}).slice(0,25);
  pendientes.forEach(function(t){carpetaTramite_(t);});
  var remaining=all.filter(function(t){return !prop_('TRAMITE_FOLDER_'+t.id);}).length;
  if(!remaining){var rel=readAll_('PE_AnexoRelaciones'),valid={};all.forEach(function(t){valid[t.id]=true;});rel.forEach(function(r){if(valid[r.tramite_id])ubicarAnexoTramite_(r);});}
  console.log(JSON.stringify({total:all.length,carpetasCreadasEnLote:pendientes.length,pendientes:remaining,anexosOrganizados:!remaining}));
 }finally{lock.releaseLock();}
}
